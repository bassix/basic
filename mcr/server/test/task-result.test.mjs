import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRedactor } from "../redact.mjs";
import { SnapshotStore } from "../store.mjs";
import { backupDatabase, restoreDatabase } from "../db-tool.mjs";
import { createTaskRunner } from "../workbench/tasks.mjs";
import { parseStatus } from "../workbench/worktree.mjs";
import { CANARY, ok } from "./helpers/tasks.mjs";

const LARGE_RESULT_ID = "abcd1234";
const RESULT_ID = "efgh5678";
const RESTART_RESULT_ID = "ijkl9012";
const STATUS_RECORDS = 80500;
const STATUS_BYTES = 1024 * 1024;

test("a large completed task result persists intact and the restarted runner accepts another task", async () => {
  const porcelain = Array.from({ length: STATUS_RECORDS }, (_, index) => ` M f${String(index).padStart(8, "0")}\0`).join("");
  assert.ok(Buffer.byteLength(porcelain) < STATUS_BYTES);
  assert.ok(Buffer.byteLength(porcelain) >= STATUS_BYTES - 25000, "the synthetic Git status is close to the producer limit");
  const changed = parseStatus(porcelain);
  assert.equal(changed.length, STATUS_RECORDS);

  const dataDir = mkdtempSync(join(tmpdir(), "mcr-large-result-"));
  const store = new SnapshotStore(dataDir);
  store.load();
  let ids = [LARGE_RESULT_ID, RESULT_ID, RESTART_RESULT_ID];
  let statusReads = 0;
  let processStarts = 0;
  const runner = createTaskRunner({
    store,
    root: "/repo",
    issueState: async () => "open",
    worktrees: {
      create: async () => {},
      changedFiles: async () => statusReads++ === 0 ? changed : [{ status: "M", path: "README.md" }],
      lines: async () => ({ product: 1, tests: 0, docs: 0 }),
      diff: async () => statusReads === 1 ? "--- a/README.md\n+++ b/README.md\n+token ghp_eeeeeeeeeeeeeeeeeeeeeeeeeeeeee\n" : "+next task\n",
    },
    startProcess: () => {
      const first = processStarts++ === 0;
      const output = first ? `done ${CANARY} ghp_${"a".repeat(30)}` : "next task done";
      return { done: Promise.resolve({ code: 0, reason: null, output, bytes: Buffer.byteLength(output) }), cancel: () => {}, output: () => output };
    },
    redact: createRedactor({ root: "/repo", home: "/home/x" }),
    makeId: () => ids.shift(),
  });

  try {
  await runner.start(ok);
  await runner.idle();

  const completed = runner.get(LARGE_RESULT_ID);
  assert.equal(completed.state, "succeeded");
  assert.equal(completed.reason, null);
  assert.equal(completed.exit, 0);
  assert.deepEqual(completed.changed, changed);
  assert.equal(completed.output, `done ${CANARY} [REDACTED]`);
  assert.equal(completed.diff, "--- a/README.md\n+++ b/README.md\n+token [REDACTED]\n");
  const completedRecord = store.tasks.get(LARGE_RESULT_ID);
  assert.ok(Buffer.byteLength(JSON.stringify(completedRecord)) > STATUS_BYTES);

  await runner.start(ok);
  await runner.idle();
  assert.equal(runner.get(RESULT_ID).state, "succeeded", "the same runner accepts another task after the large result completes");

  const backupDir = join(dataDir, "backup-check");
  const backupSource = new SnapshotStore(backupDir);
  try {
    backupSource.load();
    backupSource.tasks.save(completedRecord);
    await backupDatabase(backupDir, "large-result-backup.db");
    backupSource.tasks.save({ ...completedRecord, state: "failed", reason: "post-backup change" });
  } finally {
    backupSource.close();
  }
  restoreDatabase(backupDir, "large-result-backup.db");
  const backupRestored = new SnapshotStore(backupDir);
  try {
    backupRestored.load();
    assert.deepEqual(backupRestored.tasks.get(completedRecord.id), completedRecord);
  } finally {
    backupRestored.close();
  }

  const legacyDir = join(dataDir, "legacy-import");
  mkdirSync(join(legacyDir, "tasks"), { recursive: true, mode: 0o700 });
  const legacyPath = join(legacyDir, "tasks", `${completedRecord.id}.json`);
  const legacyBytes = Buffer.from(`${JSON.stringify(completedRecord)}\n`);
  writeFileSync(legacyPath, legacyBytes, { mode: 0o600 });
  const legacyStore = new SnapshotStore(legacyDir);
  try {
    legacyStore.load();
    assert.deepEqual(legacyStore.tasks.get(completedRecord.id), completedRecord);
    assert.deepEqual(readFileSync(legacyPath), legacyBytes, "legacy import leaves its source record unchanged");
    const [legacyBackup] = readdirSync(legacyDir).filter((name) => name.startsWith("tasks-backup-"));
    assert.ok(legacyBackup);
    assert.deepEqual(JSON.parse(readFileSync(join(legacyDir, legacyBackup, "tasks", `${completedRecord.id}.json`), "utf8")), completedRecord);
  } finally {
    legacyStore.close();
  }

  await runner.shutdown();
  store.close();

  const reopened = new SnapshotStore(dataDir);
  try {
    reopened.load();
    const restoredTask = reopened.tasks.get(LARGE_RESULT_ID);
    assert.equal(restoredTask.state, "succeeded", "a completed task stays succeeded after restart");
    assert.deepEqual(restoredTask.changed, changed);
    assert.equal(restoredTask.output, completed.output);
    assert.equal(restoredTask.diff, completed.diff);

    const restartedRunner = createTaskRunner({
      store: reopened,
      root: "/repo",
      issueState: async () => "open",
      worktrees: {
        create: async () => {},
        changedFiles: async () => [{ status: "M", path: "README.md" }],
        lines: async () => ({ product: 1, tests: 0, docs: 0 }),
        diff: async () => "+next task\n",
      },
      startProcess: () => ({ done: Promise.resolve({ code: 0, reason: null, output: "next task done", bytes: 15 }), cancel: () => {}, output: () => "next task done" }),
      redact: createRedactor({ root: "/repo" }),
      makeId: () => RESTART_RESULT_ID,
    });
    try {
      const afterRestart = restartedRunner.get("abcd1234");
      assert.equal(afterRestart.state, "succeeded", "only a persisted running task is failed on restart");
      assert.deepEqual(afterRestart.changed, changed);
      assert.equal(afterRestart.output, completed.output);
      assert.equal(afterRestart.diff, completed.diff);
      await restartedRunner.start(ok);
      await restartedRunner.idle();
      assert.equal(restartedRunner.get(RESTART_RESULT_ID).state, "succeeded");
    } finally {
      await restartedRunner.shutdown();
    }
  } finally {
    reopened.close();
  }
  } finally {
    await runner.shutdown();
    store.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});
