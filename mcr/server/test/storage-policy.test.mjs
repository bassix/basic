import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupDatabase, restoreDatabase } from "../db-tool.mjs";
import { SnapshotStore } from "../store.mjs";
import { createStoragePolicy } from "../storage-secrets.mjs";

const secret = "canary643zzzz";
const dirs = [], stores = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-storage-policy-"));
  dirs.push(dir);
  return dir;
};
const openStore = (dir) => {
  const store = new SnapshotStore(dir, { secrets: [secret] });
  stores.push(store);
  store.load();
  return store;
};
const task = (id, prompt) => ({
  id,
  issue: 643,
  title: "Retain the public goal",
  agent: "codex",
  prompt,
  state: "succeeded",
  created_at: "2026-11-06T10:00:00.000Z",
  branch: `feature/wb-${id}-storage-policy`,
  worktree: `.cache/worktrees/wb-${id}`,
  output: "Completed safely.",
  changed: [],
  lines: null,
});
const assertNoSecret = (paths) => {
  for (const path of paths.filter(existsSync)) {
    assert.equal(readFileSync(path).includes(Buffer.from(secret)), false);
  }
};
const backupDirs = (dir) => readdirSync(dir).filter((name) => name.startsWith("tasks-backup-"));

after(() => {
  for (const store of stores) store.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

test("configured opaque credentials make their complete structured and JSON-text entries private", () => {
  const sanitize = createStoragePolicy({ secrets: [secret] });
  const structured = sanitize({
    goal: "Public goal survives.",
    [`private-${secret}`]: { detail: "private value" },
    nested: { [`key-${secret}`]: "nested private value", retained: "public nested value" },
    credentialValue: secret,
    identity: { id: "task643a", issue: 643 },
  });
  assert.deepEqual(structured, {
    goal: "Public goal survives.",
    "[REDACTED]": "[REDACTED]",
    nested: { "[REDACTED]": "[REDACTED]", retained: "public nested value" },
    credentialValue: "[REDACTED]",
    identity: { id: "task643a", issue: 643 },
  });

  const jsonText = String.raw`{"public":"Public JSON value survives.","private-\u0063anary643zzzz":{"detail":"private JSON entry"},"credentialValue":"canary643zzzz","retained":"public JSON value","identity":"task643a"}`;
  const safeText = sanitize(jsonText);
  assert.equal(typeof safeText, "string");
  assert.deepEqual(JSON.parse(safeText), {
    public: "Public JSON value survives.",
    "[REDACTED]": "[REDACTED]",
    credentialValue: "[REDACTED]",
    retained: "public JSON value",
    identity: "task643a",
  });
  assert.equal(safeText.includes(secret), false);
  const insideProse = `Public header.\n"note": ${JSON.stringify({ retained: "public", value: secret }).replace("canary", "\\u0063anary")}\nPublic footer.`;
  const safeProse = sanitize(insideProse);
  assert.equal(safeProse.includes(secret), false);
  assert.equal(safeProse.includes("\\u0063anary"), false);
  assert.ok(safeProse.startsWith("Public header.") && safeProse.endsWith("Public footer."));
  assert.ok(safeProse.includes('"retained":"public"'));
});

test("sanitized key collisions fail before a task row or prompt revision is written", () => {
  const dir = temp(), store = openStore(dir);
  const prompt = JSON.stringify({
    [`first-${secret}`]: "private one",
    [`second-${secret}`]: "private two",
    goal: "Public goal survives.",
  });
  assert.throws(() => store.tasks.save(task("task643b", prompt)), { code: "CREDENTIAL_KEY_COLLISION" });
  assert.equal(store.tasks.get("task643b"), null);
  assert.equal(store.db.prepare("SELECT count(*) AS count FROM prompt_revisions WHERE task_id=?").get("task643b").count, 0);
});

test("legacy originals stay byte-for-byte intact while sanitized backups and restored SQLite state stay secret-free", async () => {
  const dir = temp(), legacyId = "task643c";
  const legacyRecord = task(legacyId, JSON.stringify({
    goal: "Legacy public goal survives.",
    [`private-${secret}`]: "private legacy value",
    identity: legacyId,
  }));
  legacyRecord.changed = [{ status: "M", path: "README.md", [`private-${secret}`]: "private nested task value" }];
  mkdirSync(join(dir, "tasks"), { recursive: true, mode: 0o700 });
  const originalPath = join(dir, "tasks", `${legacyId}.json`);
  writeFileSync(originalPath, JSON.stringify(legacyRecord), { mode: 0o600 });
  const originalBytes = readFileSync(originalPath);

  const store = openStore(dir);
  const imported = store.tasks.get(legacyId);
  const parsedPrompt = JSON.parse(imported.prompt);
  assert.equal(parsedPrompt.goal, "Legacy public goal survives.");
  assert.equal(parsedPrompt.identity, legacyId);
  assert.deepEqual(parsedPrompt["[REDACTED]"], "[REDACTED]");
  assert.deepEqual(imported.changed, [{ status: "M", path: "README.md", "[REDACTED]": "[REDACTED]" }]);
  assert.deepEqual(readFileSync(originalPath), originalBytes);

  await backupDatabase(dir, "policy-vacuum-backup.db", { secrets: [secret] });
  const privateBackup = backupDirs(dir)[0];
  const artifacts = [
    "mcr.db", "mcr.db-wal", "mcr.db-shm", "policy-vacuum-backup.db",
    join(privateBackup, "manifest.json"), join(privateBackup, "tasks", `${legacyId}.json`),
  ].map((name) => join(dir, name));
  for (const name of ["mcr.db", "mcr.db-wal", "mcr.db-shm"]) assert.equal(existsSync(join(dir, name)), true);
  assertNoSecret(artifacts);
  store.close();

  const restarted = openStore(dir);
  assert.equal(JSON.stringify(restarted.tasks.get(legacyId)).includes(secret), false);
  restarted.close();
  restoreDatabase(dir, "policy-vacuum-backup.db", { secrets: [secret] });
  const restored = openStore(dir);
  assert.equal(JSON.stringify(restored.tasks.get(legacyId)).includes(secret), false);
  assertNoSecret(artifacts);
  restored.close();
  assert.deepEqual(readFileSync(originalPath), originalBytes);
});


test("a configured credential in a legacy filename fails before manifest creation", () => {
  const dir = temp(), id = "canary64";
  mkdirSync(join(dir, "tasks"), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "tasks", `${id}.json`), JSON.stringify(task(id, "Public goal.")), { mode: 0o600 });
  const store = new SnapshotStore(dir, { secrets: [id] });
  stores.push(store);
  assert.throws(() => store.load(), { code: "TASK_RECORD" });
  assert.deepEqual(backupDirs(dir), [], "no manifest or sanitized identity path is written");
});


test("deep structured or JSON input fails within a bounded sanitizer depth and the policy remains usable", () => {
  const sanitize = createStoragePolicy();
  let structured = { public: "goal" };
  for (let i = 0; i < 512; i++) structured = { nested: structured };
  for (const value of [structured, "[".repeat(5000) + "0" + "]".repeat(5000)]) {
    assert.throws(() => sanitize(value), { code: "STORAGE_COMPLEXITY" });
    assert.deepEqual(sanitize({ public: "goal" }), { public: "goal" }, "a rejected input cannot poison the policy depth");
  }
});
