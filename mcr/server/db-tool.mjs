// Local operations only. All arguments are relative names inside MCR_DATA_DIR; no HTTP route exposes this tool.
import { DatabaseSync } from "node:sqlite";
import { randomUUID } from "node:crypto";
import { compactDatabase } from "./database-copy.mjs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { DB_NAME, SCHEMA_VERSION, StoreError, inspectDatabase, isOtherWriter, regular, storageJail } from "./database.mjs";
import { assertNoTaskFinalization } from "./task-store.mjs";
import { SnapshotStore } from "./store.mjs";
import { assertSafeEvidence, assertSafeEvidenceBytes, evidencePolicyKey } from "./evidence-audit.mjs";
import { createStoragePolicy } from "./storage-secrets.mjs";
import { loadConfig } from "./config.mjs";

function configuredSecrets() {
  // Read configuration only. Listener/exposure settings do not start a network service here.
  const config = loadConfig({ env: { ...process.env, MCR_BIND: "127.0.0.1", MCR_PUBLISH_BIND: "127.0.0.1",
    CADDY_BIND: "127.0.0.1", NGINX_BIND: "127.0.0.1", MCR_QA_PROXY_BIND: "127.0.0.1", MCR_QA_NGINX_BIND: "127.0.0.1" } });
  return [config.gitea?.token, config.workbench?.pullToken];
}

function privateDatabase(jail, name) {
  if (!/^[a-zA-Z0-9][\w.-]*\.db$/.test(name)) throw new StoreError("DATABASE_NAME");
  if (!regular(jail, name)) throw new StoreError("MISSING");
  for (const suffix of ["-wal", "-shm"]) regular(jail, name + suffix);
  return new DatabaseSync(jail.path(name), { readOnly: true });
}
function vacuum(jail, source, target) {
  if (!/^[a-zA-Z0-9][\w.-]*\.db$/.test(target) || target === DB_NAME) throw new StoreError("BACKUP_NAME");
  jail.writeNew(target, "");
  try {
    const db = privateDatabase(jail, source);
    try { db.prepare("VACUUM INTO ?").run(jail.path(target)); } finally { db.close(); }
  } catch (error) { jail.remove(target); throw error; }
}
export function checkDatabase(dir, name = DB_NAME) {
  const jail = storageJail(dir);
  const db = privateDatabase(jail, name);
  try { return inspectDatabase(db); } finally { db.close(); }
}
export async function backupDatabase(dir, name = `backup-${Date.now()}.db`, { secrets = configuredSecrets() } = {}) {
  const jail = storageJail(dir);
  if (!/^[a-zA-Z0-9][\w.-]*\.db$/.test(name) || name === DB_NAME) throw new StoreError("BACKUP_NAME");
  if (!regular(jail, DB_NAME)) throw new StoreError("MISSING");
  if (regular(jail, name)) throw new StoreError("EEXIST");
  for (const suffix of ["-wal", "-shm"]) regular(jail, DB_NAME + suffix);
  if (regular(jail, "maintenance.lock")) throw new StoreError("MAINTENANCE");
  assertNoTaskFinalization(jail);
  const sanitize = createStoragePolicy({ secrets });
  if (sanitize(name) !== name) throw new StoreError("BACKUP_NAME");
  const source = privateDatabase(jail, DB_NAME);
  try {
    source.exec("PRAGMA busy_timeout=3000; BEGIN");
    try { assertSafeEvidence(source, sanitize, evidencePolicyKey(source, secrets)); }
    finally { source.exec("ROLLBACK"); }
  } finally { source.close(); }
  // A named private lock prevents concurrent calls from overwriting the same destination.
  const lock = `backup-${name}.lock`, temporary = `backup-stage-${randomUUID()}.db`;
  jail.writeNew(lock, String(process.pid));
  try {
    jail.writeNew(temporary, "");
    const info = await compactDatabase(dir, temporary, secrets);
    if (regular(jail, name)) throw new StoreError("EEXIST");
    if (regular(jail, "maintenance.lock")) throw new StoreError("MAINTENANCE");
    assertNoTaskFinalization(jail);
    jail.move(temporary, name);
    return { file: name, ...info };
  } finally {
    for (const file of [temporary, `${temporary}-wal`, `${temporary}-shm`, lock]) jail.remove(file);
  }
}

export function restoreDatabase(dir, name, { forceRunningWriter = false, secrets = configuredSecrets() } = {}) {
  const jail = storageJail(dir);
  if (name === DB_NAME || !regular(jail, name)) throw new StoreError("RESTORE_SOURCE");
  const info = checkDatabase(dir, name);
  if (info.schema_version < 1 || info.schema_version > SCHEMA_VERSION) throw new StoreError("SCHEMA");
  assertNoTaskFinalization(jail);
  const sanitize = createStoragePolicy({ secrets });
  const input = new DatabaseSync(jail.path(name));
  try {
    input.exec("PRAGMA busy_timeout=3000; BEGIN IMMEDIATE");
    // Leases in a sealed backup describe its original instance, not a writer of
    // this file. Keep a write reservation through validation and the staged copy.
    assertSafeEvidence(input, sanitize, evidencePolicyKey(input, secrets), { checkWriters: false, useCache: false });
    assertSafeEvidenceBytes(jail, name, secrets);
    jail.writeNew("maintenance.lock", String(process.pid));
    const temporary = `restore-${process.pid}.db`;
    try {
      for (const file of [DB_NAME, `${DB_NAME}-wal`, `${DB_NAME}-shm`]) regular(jail, file);
      if (regular(jail, DB_NAME)) {
        const db = new DatabaseSync(jail.path(DB_NAME));
        try {
          if (!forceRunningWriter && db.prepare("SELECT pid FROM writer_leases").all().some(isOtherWriter)) throw new StoreError("WRITER_RUNNING");
          db.exec("PRAGMA busy_timeout=3000");
          if (db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get().busy) throw new StoreError("WRITER_BUSY");
        } finally { db.close(); }
      }
      // Keep the original database recoverable until validation and rename have succeeded.
      vacuum(jail, name, temporary);
      const restored = new DatabaseSync(jail.path(temporary));
      try {
        inspectDatabase(restored);
        if (restored.prepare("SELECT max(version) v FROM schema_migrations").get().v !== info.schema_version) throw new StoreError("SCHEMA");
        restored.exec("DELETE FROM writer_leases; PRAGMA journal_mode=DELETE");
      }
      finally { restored.close(); }
      jail.remove(`${DB_NAME}-wal`);
      jail.remove(`${DB_NAME}-shm`);
      jail.move(temporary, DB_NAME);
      return info;
    } finally { jail.remove(temporary); jail.remove("maintenance.lock"); }
  } finally {
    if (input.isTransaction) input.exec("ROLLBACK");
    input.close();
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [command, dir, name, flag] = process.argv.slice(2);
  try {
    if (!dir) throw new StoreError("USAGE");
    let result;
    if (command === "backup") result = await backupDatabase(resolve(dir), name);
    else if (command === "check") result = checkDatabase(resolve(dir), name);
    else if (command === "restore") result = restoreDatabase(resolve(dir), name, { forceRunningWriter: flag === "--force-running-writer" });
    else if (command === "migrate") { const store = new SnapshotStore(resolve(dir), { secrets: configuredSecrets() }); store.load(); result = { schema_version: store.schemaVersion }; store.close(); }
    else throw new StoreError("USAGE");
    console.log(JSON.stringify(result));
  } catch (error) { console.error(`MCR database operation failed (${error instanceof StoreError ? error.code : "DATABASE"})`); process.exitCode = 1; }
}
