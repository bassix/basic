import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { mkdtempSync, rmSync, statSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { performance } from "node:perf_hooks";
import { SnapshotStore } from "../store.mjs";
import { backupDatabase, checkDatabase } from "../db-tool.mjs";
import { createTaskRunner } from "../workbench/tasks.mjs";

test("a task completion commits while a compact backup is produced and audited", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-backup-concurrency-"));
  const store = new SnapshotStore(dir);
  let complete;
  let reader;
  let copying;
  let sequence = 0;
  try {
    store.load();
    // Enough pages to exercise incremental backup, with no credentials or bodies.
    for (let n = 0; n < 16; n++) store.publish({ content: { marker: "public fixture ".repeat(36000) }, contentHash: `padding-${n}`, publishedAt: "2026-11-07T10:00:00Z" });
    const runner = createTaskRunner({
      store, root: "/repo", issueState: async () => "open",
      worktrees: { create: async () => {}, changedFiles: async () => [], lines: async () => ({ product: 0, tests: 0, docs: 0 }) },
      startProcess: () => ({ done: new Promise((resolve) => { complete = resolve; }), cancel() {}, output: () => "" }),
      redact: (text) => ({ text }), makeId: () => `backup0${++sequence}`,
    });
    await runner.start({ issue: 643, title: "Concurrent backup", prompt: "Public fixture", agent: "codex" });
    const initial = store.tasks.get("backup01");
    const timeout = store.db.prepare("PRAGMA busy_timeout").get().timeout;
    let copied = false;
    copying = backupDatabase(dir, "concurrent.db").then((info) => { copied = true; return info; });
    const start = performance.now();
    complete({ code: 0, reason: null, output: "Public completed result" });
    await runner.idle();
    assert.ok(performance.now() - start < timeout, "completion stays within the normal writer timeout");
    assert.equal(copied, false, "the completion persisted before the backup Promise settled");
    assert.equal(store.tasks.get("backup01").state, "succeeded");
    await copying;
    assert.equal(checkDatabase(dir, "concurrent.db").integrity, "ok");
    assert.equal(statSync(join(dir, "concurrent.db")).mode & 0o777, 0o600);
    reader = new DatabaseSync(join(dir, "concurrent.db"), { readOnly: true });
    const row = reader.prepare("SELECT state,payload FROM workbench_tasks WHERE id='backup01'").get();
    const saved = JSON.parse(row.payload);
    const { prompt, ...expected } = saved.state === "running" ? initial : store.tasks.get("backup01");
    assert.equal(row.state, saved.state);
    assert.deepEqual(saved, expected, "the copy contains one complete committed task generation");
    assert.equal(reader.prepare("SELECT prompt FROM prompt_revisions WHERE task_id='backup01'").get().prompt, prompt);
    assert.equal(reader.prepare("SELECT count(*) n FROM snapshots").get().n, 16);
    assert.equal(store.tasks.get("backup01").output, "Public completed result");
    await runner.start({ issue: 643, title: "Next task", prompt: "Public next fixture", agent: "codex" });
    complete({ code: 0, reason: null, output: "Next public result" });
    await runner.idle();
    assert.equal(store.tasks.get("backup02").state, "succeeded", "the runner is free after completion");
  } finally { await copying?.catch(() => {}); reader?.close(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});
