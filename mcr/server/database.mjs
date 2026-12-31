// SQLite is private instance state (#439/#639). Paths pass the same jail as subprocess work files.
import { DatabaseSync } from "node:sqlite";
import { lstatSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { createJail } from "./jail.mjs";
import { LOG_HISTORY_SCHEMA } from "./log-history-schema.mjs";

export const DB_NAME = "mcr.db";
export const SCHEMA_VERSION = 3;
export class StoreError extends Error {
  constructor(code) { super(`Storage invalid (${code})`); this.code = code; }
}
export function inspectDatabase(db) {
  const integrity = db.prepare("PRAGMA integrity_check").all().map((row) => row.integrity_check);
  if (integrity.length !== 1 || integrity[0] !== "ok" || db.prepare("PRAGMA foreign_key_check").all().length) throw new StoreError("INTEGRITY");
  const schema_version = db.prepare("PRAGMA user_version").get().user_version;
  if (schema_version >= 2 && db.prepare("SELECT 1 FROM workbench_tasks t LEFT JOIN prompt_revisions p ON p.task_id=t.id WHERE p.task_id IS NULL LIMIT 1").get()) throw new StoreError("INTEGRITY");
  return { integrity: "ok", schema_version };
}
export function storageJail(dir) { return createJail(dir, (code) => new StoreError(code)); }
export function regular(jail, name) {
  const info = lstatSync(jail.path(name), { throwIfNoEntry: false });
  if (info && (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1)) throw new StoreError(info.isSymbolicLink() ? "SYMLINK" : "NOT_FILE");
  return info;
}
export function transaction(db, action) {
  db.exec("BEGIN IMMEDIATE");
  try { const result = action(); db.exec("COMMIT"); return result; }
  catch (error) { db.exec("ROLLBACK"); throw error; }
}
const migrations = [String.raw`
  CREATE TABLE schema_migrations(version INTEGER PRIMARY KEY, applied_at TEXT NOT NULL);
  -- Derived evidence from Git/Gitea/logs: reproducible, never a second editable authority.
  CREATE TABLE snapshots(revision INTEGER PRIMARY KEY, content_hash TEXT NOT NULL, published_at TEXT NOT NULL, stored_at INTEGER NOT NULL, payload TEXT NOT NULL);
  CREATE INDEX snapshots_time ON snapshots(published_at);
  CREATE TRIGGER snapshots_immutable BEFORE UPDATE ON snapshots BEGIN SELECT RAISE(ABORT, 'immutable snapshot'); END;
  CREATE TABLE snapshot_sources(revision INTEGER REFERENCES snapshots ON DELETE CASCADE, source TEXT, status TEXT, error TEXT, PRIMARY KEY(revision,source));
  CREATE INDEX snapshot_sources_status ON snapshot_sources(source,status,revision);
  CREATE TABLE source_records(source TEXT, kind TEXT, id TEXT, status TEXT, updated_at TEXT, payload TEXT NOT NULL, PRIMARY KEY(source,kind,id));
  CREATE INDEX source_records_status ON source_records(source,kind,status,updated_at);
  CREATE TABLE events(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, source TEXT, kind TEXT, at TEXT, issue INTEGER, title TEXT, payload TEXT NOT NULL);
  CREATE INDEX events_time ON events(at,kind);
  CREATE TABLE source_states(id TEXT PRIMARY KEY, last_success_at TEXT, observed_at TEXT, partial INTEGER, payload TEXT NOT NULL);
  CREATE INDEX source_states_time ON source_states(last_success_at);
  CREATE TABLE history(revision INTEGER PRIMARY KEY, published_at TEXT NOT NULL, summary TEXT NOT NULL);
  CREATE INDEX history_time ON history(published_at);
  CREATE TABLE history_values(revision INTEGER REFERENCES history ON DELETE CASCADE, metric TEXT, agent TEXT NOT NULL DEFAULT '', value REAL, PRIMARY KEY(revision,metric,agent));
  CREATE INDEX history_values_metric ON history_values(metric,agent,revision);
  -- MCR-owned bookkeeping is separate from derived evidence.
  CREATE TABLE store_state(id INTEGER PRIMARY KEY CHECK(id=1), highest_revision INTEGER NOT NULL DEFAULT 0, current_revision INTEGER REFERENCES snapshots ON DELETE SET NULL, events_rotated_total INTEGER NOT NULL DEFAULT 0);
  INSERT INTO store_state(id) VALUES(1);
  CREATE TABLE retention_settings(id INTEGER PRIMARY KEY CHECK(id=1), max_revisions INTEGER, max_age_ms INTEGER, max_events INTEGER, max_seen INTEGER);
  CREATE TABLE seen(seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE);
  CREATE TABLE import_progress(name TEXT PRIMARY KEY, cursor INTEGER NOT NULL DEFAULT 0, complete INTEGER NOT NULL DEFAULT 0, backup TEXT);
  CREATE TABLE writer_leases(id TEXT PRIMARY KEY, pid INTEGER NOT NULL, opened_at TEXT NOT NULL);
`, String.raw`
  CREATE TABLE workbench_tasks(id TEXT PRIMARY KEY NOT NULL, issue INTEGER NOT NULL CHECK(issue>0), agent TEXT NOT NULL, state TEXT NOT NULL, created_at TEXT NOT NULL, payload TEXT NOT NULL);
  CREATE INDEX workbench_tasks_issue ON workbench_tasks(issue,created_at,id);
  CREATE INDEX workbench_tasks_state ON workbench_tasks(state,created_at,id);
  -- A revision is the prompt of one run. Legacy runs carry no predecessor link.
  CREATE TABLE prompt_revisions(task_id TEXT PRIMARY KEY NOT NULL REFERENCES workbench_tasks(id) ON DELETE RESTRICT, prompt TEXT NOT NULL);
  CREATE TRIGGER prompt_revisions_immutable_update BEFORE UPDATE ON prompt_revisions BEGIN SELECT RAISE(ABORT, 'immutable prompt revision'); END;
  CREATE TRIGGER prompt_revisions_immutable_delete BEFORE DELETE ON prompt_revisions BEGIN SELECT RAISE(ABORT, 'immutable prompt revision'); END;
`, LOG_HISTORY_SCHEMA];
const VERSION_SQL = ["PRAGMA user_version=1", "PRAGMA user_version=2", "PRAGMA user_version=3"];
export function openDatabase(jail) {
  jail.ensureRoot();
  for (const name of [DB_NAME, `${DB_NAME}-wal`, `${DB_NAME}-shm`, "maintenance.lock"]) if (regular(jail, name)) jail.chmod(name, 0o600);
  if (regular(jail, "maintenance.lock")) throw new StoreError("MAINTENANCE");
  if (!regular(jail, DB_NAME)) jail.writeNew(DB_NAME, "");
  jail.chmod(DB_NAME, 0o600);
  const db = new DatabaseSync(jail.path(DB_NAME));
  try {
    db.exec("PRAGMA foreign_keys=ON; PRAGMA busy_timeout=3000; PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA journal_size_limit=16777216");
    const version = db.prepare("PRAGMA user_version").get().user_version;
    if (version > SCHEMA_VERSION) throw new StoreError("SCHEMA_NEWER");
    for (let i = version; i < migrations.length; i++) transaction(db, () => {
      db.exec(migrations[i]);
      db.prepare("INSERT INTO schema_migrations VALUES(?,?)").run(i + 1, new Date().toISOString());
      // A fixed numbered schema step, never SQL built from input.
      db.exec(VERSION_SQL[i]);
    });
    return db;
  } catch (error) { db.close(); throw error; }
}

// PIDs only identify processes in this namespace. Uncertain probes (including EPERM) fail closed.
export function isOtherWriter({ pid }) {
  if (pid === process.pid) return false;
  try { process.kill(pid, 0); return true; } catch (error) { return error.code !== "ESRCH"; }
}

// Called inside the same write transaction as the evidence policy update.
export function publishLease(db) {
  const remove = db.prepare("DELETE FROM writer_leases WHERE id=?");
  let removed = 0;
  for (const row of db.prepare("SELECT id,pid FROM writer_leases").all()) {
    if (!isOtherWriter(row)) removed += remove.run(row.id).changes;
  }
  const id = randomUUID();
  db.prepare("INSERT INTO writer_leases VALUES(?,?,?)").run(id, process.pid, new Date().toISOString());
  return { id, removed };
}
