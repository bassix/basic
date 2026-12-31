import { EVIDENCE_POLICY } from "../evidence-audit.mjs";
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { SnapshotStore, StoreError } from "../store.mjs";
import { backupDatabase, restoreDatabase } from "../db-tool.mjs";

const CANARY = "mcr-old-config-residue-canary-643-opaque";
const dirs = [];
const stores = [];

function directory() {
  const dir = mkdtempSync(join(tmpdir(), "mcr-backup-residue-"));
  dirs.push(dir);
  return dir;
}

function open(dir, secrets = []) {
  const store = new SnapshotStore(dir, { secrets });
  store.load();
  stores.push(store);
  return store;
}

function putEvent(store, id, title = `Synthetic fixture ${CANARY}`) {
  store.db.prepare("INSERT INTO events(id,source,kind,at,issue,title,payload) VALUES(?,?,?,?,?,?,?)")
    .run(id, "synthetic", "log", "2026-11-07T10:00:00.000Z", 643, title, JSON.stringify({ title }));
}

function deleteAndCheckpoint(store, id) {
  store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
  store.db.prepare("DELETE FROM events WHERE id=?").run(id);
  store.db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
}

function filesBelow(root) {
  const files = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) files.push(relative(root, path));
    }
  };
  visit(root);
  return files.sort();
}

function bytes(path) { return readFileSync(path); }
function contains(buffer, value = CANARY) { return buffer.includes(Buffer.from(value)); }
function digest(path) { return createHash("sha256").update(bytes(path)).digest("hex"); }
function fileState(dir) { return Object.fromEntries(filesBelow(dir).map((name) => [name, digest(join(dir, name))])); }
function residueError(error) { return error instanceof StoreError && error.code === "EVIDENCE_UNSAFE" && !error.message.includes(CANARY); }

function assertSourceUnchanged(dir, before) {
  for (const [name, priorHash] of Object.entries(before)) assert.equal(digest(join(dir, name)), priorHash, `source artifact ${name} is unchanged`);
  const added = filesBelow(dir).filter((name) => !(name in before));
  assert.ok(added.every((name) => ["mcr.db-wal", "mcr.db-shm"].includes(name)), `only empty SQLite connection companions may be created: ${added.join(", ")}`);
  for (const name of added) assert.equal(contains(bytes(join(dir, name))), false, `new SQLite companion ${name} contains no canary`);
}

function assertNoStageOrLock(dir) {
  assert.deepEqual(
    readdirSync(dir).filter((name) => /stage|staging|maintenance\.lock/i.test(name)),
    [],
    "temporary staging and maintenance lock files are removed",
  );
}

after(() => {
  for (const store of stores) store.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

test("backup removes deleted opaque credential residue while preserving its input", async () => {
  const dir = directory();
  const store = open(dir);
  putEvent(store, "deleted-residue-643", `Synthetic old-policy value ${CANARY} ${"x".repeat(8000)}`);
  deleteAndCheckpoint(store, "deleted-residue-643");
  store.close();

  const inputFiles = filesBelow(dir);
  assert.ok(inputFiles.some((name) => contains(bytes(join(dir, name)))), "deleted canary remains in source DB/WAL bytes");
  const inputBefore = fileState(dir);

  await backupDatabase(dir, "clean.db", { secrets: [CANARY] });

  for (const [name, priorHash] of Object.entries(inputBefore)) assert.equal(digest(join(dir, name)), priorHash, `source artifact ${name} is unchanged`);
  const created = filesBelow(dir).filter((name) => !(name in inputBefore));
  assert.ok(created.includes("clean.db"), "the requested backup is published");
  for (const name of created) assert.equal(contains(bytes(join(dir, name))), false, `new artifact ${name} contains no canary`);
  assertNoStageOrLock(dir);
});

test("backup refuses a live opaque credential without publishing or leaving temporary files", async () => {
  const dir = directory();
  const store = open(dir);
  putEvent(store, "live-residue-643");
  store.close();
  const before = fileState(dir);

  await assert.rejects(backupDatabase(dir, "refused.db", { secrets: [CANARY] }), residueError);

  assertSourceUnchanged(dir, before);
  assert.equal(existsSync(join(dir, "refused.db")), false);
  assertNoStageOrLock(dir);
});

test("backup reaudits staged rows even after a policy stamp and removes rejected staging", async () => {
  const dir = directory();
  const store = open(dir, [CANARY]);
  assert.equal(store.db.prepare("SELECT complete FROM import_progress WHERE name=?").get(EVIDENCE_POLICY).complete, 1);
  putEvent(store, "direct-sql-residue-643");
  store.close();
  const before = fileState(dir);

  await assert.rejects(backupDatabase(dir, "direct-sql-refused.db", { secrets: [CANARY] }), residueError);

  assertSourceUnchanged(dir, before);
  assert.equal(existsSync(join(dir, "direct-sql-refused.db")), false);
  assertNoStageOrLock(dir);
});

test("restore refuses a raw-page copy with deleted credential bytes without replacing its target", async () => {
  const sourceDir = directory();
  const source = open(sourceDir);
  putEvent(source, "raw-page-residue-643", `Synthetic legacy page ${CANARY} ${"y".repeat(8000)}`);
  deleteAndCheckpoint(source, "raw-page-residue-643");
  source.close();
  assert.ok(contains(bytes(join(sourceDir, "mcr.db"))), "the raw input copy contains deleted canary bytes");

  const targetDir = directory();
  const target = open(targetDir, [CANARY]);
  target.addEvents([]);
  target.addEvents([{ id: "target-event-643", kind: "log", at: "2026-11-07T10:01:00.000Z", title: "Keep this synthetic target" }]);
  target.close();
  const targetBefore = fileState(targetDir);
  const incoming = join(targetDir, "incoming-raw.db");
  copyFileSync(join(sourceDir, "mcr.db"), incoming);

  const incomingBefore = digest(incoming);
  await assert.rejects(async () => restoreDatabase(targetDir, "incoming-raw.db", { secrets: [CANARY] }), residueError);

  assert.equal(digest(join(targetDir, "mcr.db")), targetBefore["mcr.db"]);
  assertNoStageOrLock(targetDir);
  assert.equal(existsSync(incoming), true);
  assert.equal(digest(incoming), incomingBefore, "the refused incoming raw page copy remains unchanged");
  const copied = new DatabaseSync(incoming, { readOnly: true });
  try { assert.equal(copied.prepare("SELECT count(*) AS n FROM events").get().n, 0); }
  finally { copied.close(); }
});
