import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { SnapshotStore } from "../store.mjs";
import { SCHEMA_VERSION } from "../database.mjs";
import { backupDatabase, checkDatabase, restoreDatabase } from "../db-tool.mjs";
import { historyReport, importHistory } from "../history-tool.mjs";
import { LogHistoryStore } from "../log-history-store.mjs";
import { backfillLogHistory } from "../log-history-import.mjs";

const dirs = [];
const CLI = fileURLToPath(new URL("../history-tool.mjs", import.meta.url));
const BODY_CANARY = "HISTORY-BODY-CANARY-781-4d91";
const temp = () => { const dir = mkdtempSync(join(tmpdir(), "mcr-history-tool-")); dirs.push(dir); return dir; };
const project = () => {
  const root = temp();
  const logs = join(root, "ai-log");
  mkdirSync(logs, { recursive: true, mode: 0o700 });
  return { root, logs };
};
const eventLog = (time, body = "synthetic body") => `# ${time} CEST · adam → codex\n\n${body}\n`;
const cli = (command, dataDir, root = null) => JSON.parse(execFileSync(process.execPath, [CLI, command, dataDir, ...(root ? [root] : [])], {
  encoding: "utf8",
  env: { PATH: process.env.PATH ?? "" },
}));
const publish = (store, marker) => store.publish({ content: { marker }, contentHash: marker, publishedAt: "2026-11-07T10:00:00.000Z" });
const makeStore = (dir) => { const store = new SnapshotStore(dir); store.load(); return store; };

function seedSchema(dir, version) {
  const store = makeStore(dir);
  publish(store, `schema-${version}-fixture`);
  store.close();
  const db = new DatabaseSync(join(dir, "mcr.db"));
  try {
    db.exec("PRAGMA foreign_keys=OFF; PRAGMA journal_mode=DELETE");
    if (version < 3) db.exec("DROP TABLE log_history_rollups; DROP TABLE log_history_files; DROP TABLE log_history_events; DROP TABLE log_history_state");
    if (version < 2) db.exec("DROP TABLE prompt_revisions; DROP TABLE workbench_tasks");
    db.prepare("DELETE FROM schema_migrations WHERE version > ?").run(version);
    db.exec(`PRAGMA user_version=${version}`);
  } finally { db.close(); }
}


after(() => { for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

test("history report CLI is read-only for an existing pre-archive database", () => {
  const dir = temp();
  seedSchema(dir, 2);
  const dbPath = join(dir, "mcr.db");
  const before = readFileSync(dbPath);
  assert.deepEqual(historyReport(dir), { available: false, complete: false, reason: "Historical log metadata has not been imported" });
  assert.deepEqual(cli("report", dir), { available: false, complete: false, reason: "Historical log metadata has not been imported" });
  assert.deepEqual(readFileSync(dbPath), before, "report must not migrate or write the database");
  const check = new DatabaseSync(dbPath, { readOnly: true });
  try {
    assert.equal(check.prepare("PRAGMA user_version").get().user_version, 2);
    assert.equal(check.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='log_history_state'").get(), undefined);
  } finally { check.close(); }
});

test("history import backs up schema 2 before upgrading, and completed repeats create no backup", async () => {
  const dir = temp();
  const { root, logs } = project();
  writeFileSync(join(logs, "one.md"), eventLog("2026-11-07 10:00:00"), { mode: 0o600 });
  seedSchema(dir, 2);

  const first = cli("backfill", dir, root);
  assert.equal(first.repeated, false);
  assert.equal(first.backup.schema_version, 2, "the required backup is still the original schema");
  assert.equal(checkDatabase(dir).schema_version, 3);
  assert.equal(first.report.complete, true);
  assert.equal(first.report.events, 1);
  assert.equal(first.report.first_day, "2026-11-07");
  assert.equal(readdirSync(dir).filter((name) => name.startsWith("before-history-")).length, 1);

  const repeated = await importHistory(dir, root);
  assert.equal(repeated.repeated, true);
  assert.equal(repeated.backup, null);
  assert.equal(readdirSync(dir).filter((name) => name.startsWith("before-history-")).length, 1);
  assert.equal(cli("backfill", dir, root).repeated, true);
  assert.equal(cli("report", dir).complete, true);
  assert.equal(readdirSync(dir).filter((name) => name.startsWith("before-history-")).length, 1);
});

test("history import resumes a committed cursor and keeps message bodies out of private state", async () => {
  const dir = temp();
  const { root, logs } = project();
  for (let index = 0; index < 205; index++) {
    const time = new Date(Date.UTC(2026, 0, 1, 0, 0, index)).toISOString().slice(0, 19).replace("T", " ");
    writeFileSync(join(logs, `event-${String(index).padStart(3, "0")}.md`), eventLog(time, index === 204 ? BODY_CANARY : "synthetic fixture body"), { mode: 0o600 });
  }

  const store = makeStore(dir);
  const history = new LogHistoryStore({ db: store.db, write: (action) => store.write(action) });
  const controller = new AbortController();
  const partial = await backfillLogHistory({ root, history, signal: controller.signal, onChunk: () => controller.abort() });
  assert.equal(partial.interrupted, true);
  assert.equal(partial.processed_files, 100);
  store.close();

  const resumed = cli("backfill", dir, root);
  assert.equal(resumed.repeated, false);
  assert.equal(resumed.report.complete, true);
  assert.equal(resumed.report.processed_files, 205);
  assert.equal(resumed.report.events, 205);
  assert.equal(resumed.report.skip_reasons.duplicate_metadata ?? 0, 0);
  assert.ok(resumed.backup?.file);

  // This newly created backup is a pre-import copy with no canary source content. Do not generalize
  // this check to arbitrary preexisting backups, which may contain content from earlier versions.
  const privateFiles = ["mcr.db", "mcr.db-wal", "mcr.db-shm", resumed.backup.file].filter((name) => existsSync(join(dir, name)));
  for (const name of privateFiles) assert.equal(readFileSync(join(dir, name)).includes(Buffer.from(BODY_CANARY)), false, name);
  const db = new DatabaseSync(join(dir, "mcr.db"), { readOnly: true });
  try {
    const snapshots = db.prepare("SELECT payload FROM snapshots").all().map((row) => row.payload);
    assert.equal(JSON.stringify(snapshots).includes(BODY_CANARY), false);
    assert.equal(db.prepare("SELECT count(*) n FROM log_history_events").get().n, 205);
  } finally { db.close(); }
  const snapshotDir = join(dir, "snapshots");
  if (existsSync(snapshotDir)) for (const name of readdirSync(snapshotDir)) {
    assert.equal(readFileSync(join(snapshotDir, name)).includes(Buffer.from(BODY_CANARY)), false, name);
  }
});

test("schema 1 and 2 backups restore cleanly and migrate in order to schema 3", async () => {
  for (const version of [1, 2]) {
    const dir = temp();
    seedSchema(dir, version);
    const backupName = `schema-${version}.db`;
    const backup = await backupDatabase(dir, backupName);
    assert.equal(backup.schema_version, version);

    const upgraded = makeStore(dir);
    assert.equal(upgraded.db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
    assert.deepEqual(upgraded.db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((row) => row.version), [1, 2, 3]);
    upgraded.close();

    assert.equal(restoreDatabase(dir, backupName).schema_version, version);
    const restored = makeStore(dir);
    assert.equal(restored.db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
    assert.deepEqual(restored.db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((row) => row.version), [1, 2, 3]);
    assert.equal(restored.current.marker, `schema-${version}-fixture`);
    assert.deepEqual(checkDatabase(dir), { integrity: "ok", schema_version: SCHEMA_VERSION });
    restored.close();
  }
});
