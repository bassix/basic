// Existing SQLite evidence is immutable input. Reject unsafe old rows; never silently rewrite history.
import { createHash } from "node:crypto";
import { StoreError, isOtherWriter, regular } from "./database.mjs";
import { closeSync, constants, fstatSync, openSync, readSync } from "node:fs";
import { createStorageByteMatcher } from "./storage-secrets.mjs";

export const EVIDENCE_POLICY = "evidence_policy_v2";
const identifier = (name) => {
  if (!/^[a-z][a-z0-9_]{0,63}$/.test(name)) throw new StoreError("AUDIT_SCHEMA");
  return `"${name}"`;
};

export function evidencePolicyKey(db, secrets = []) {
  const known = [...new Set(secrets.filter((value) => value !== undefined && value !== null && value !== ""))].sort();
  // A digest identifies the exact policy/configuration; credentials themselves are never persisted.
  return createHash("sha256").update(JSON.stringify([EVIDENCE_POLICY, db.prepare("PRAGMA user_version").get().user_version, known])).digest("hex");
}

export function assertSafeEvidence(db, sanitize, key, { checkWriters = true, useCache = true } = {}) {
  const hasProgress = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='import_progress'").get();
  const saved = hasProgress ? db.prepare("SELECT complete,backup FROM import_progress WHERE name=?").get(EVIDENCE_POLICY) : null;
  if (useCache && saved?.complete && saved.backup === key) return { cached: true, rows: 0 };
  // A first/policy-changed audit is an offline cutover. An old live writer has
  // not established this policy and must not invalidate a completed check later.
  if (checkWriters && db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='writer_leases'").get()) {
    if (db.prepare("SELECT pid FROM writer_leases").all().some(isOtherWriter)) throw new StoreError("WRITER_RUNNING");
  }
  let rows = 0;
  // Only SQLite-owned schema names become identifiers, with a strict local allowlist grammar.
  // Values remain data. Iterate one row at a time; no all-history payload enters memory or HTTP.
  const tables = db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name NOT GLOB 'sqlite_*' ORDER BY name").all();
  for (const { name } of tables) {
    for (const row of db.prepare(`SELECT * FROM ${identifier(name)}`).iterate()) {
      if (name === "import_progress" && row.name === EVIDENCE_POLICY) continue;
      try {
        if (Object.values(row).some((value) => value instanceof Uint8Array)
            || JSON.stringify(row) !== JSON.stringify(sanitize(row))) throw new StoreError("EVIDENCE_UNSAFE");
      } catch { throw new StoreError("EVIDENCE_UNSAFE"); }
      rows++;
    }
  }
  return { cached: false, rows };
}

export function assertSafeEvidenceBytes(jail, name, secrets = []) {
  const matcher = createStorageByteMatcher({ secrets });
  for (const file of [name, `${name}-wal`, `${name}-shm`]) {
    if (!regular(jail, file)) continue;
    const fd = openSync(jail.path(file), constants.O_RDONLY | constants.O_NOFOLLOW);
    try {
      const info = fstatSync(fd);
      if (!info.isFile() || info.nlink !== 1) throw new StoreError("NOT_FILE");
      const chunk = Buffer.alloc(64 * 1024);
      let tail = Buffer.alloc(0), count;
      while ((count = readSync(fd, chunk))) {
        const bytes = Buffer.concat([tail, chunk.subarray(0, count)]);
        if (matcher.unsafe(bytes)) throw new StoreError("EVIDENCE_UNSAFE");
        tail = Buffer.from(bytes.subarray(Math.max(0, bytes.length - matcher.overlap)));
      }
    } finally { closeSync(fd); }
  }
}
