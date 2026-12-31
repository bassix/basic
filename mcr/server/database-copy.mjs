// One private backup worker. VACUUM owns its read snapshot; no raw page-copy artifact exists.
import { DatabaseSync } from "node:sqlite";
import { Worker, isMainThread, parentPort, workerData } from "node:worker_threads";
import { closeSync, constants, fsyncSync, openSync } from "node:fs";
import { DB_NAME, StoreError, inspectDatabase, regular, storageJail } from "./database.mjs";
import { assertSafeEvidence, assertSafeEvidenceBytes, evidencePolicyKey } from "./evidence-audit.mjs";
import { createStoragePolicy } from "./storage-secrets.mjs";

export function compactDatabase(dir, target, secrets) {
  return new Promise((resolve, reject) => {
    const worker = new Worker(new URL(import.meta.url), { workerData: { dir, target, secrets } });
    let answered = false;
    worker.once("message", (result) => {
      answered = true;
      if (result.error) reject(new StoreError(result.error));
      else resolve(result.info);
    });
    worker.once("error", () => reject(new StoreError("BACKUP")));
    worker.once("exit", () => { if (!answered) reject(new StoreError("BACKUP")); });
  });
}

if (!isMainThread) {
  const { dir, target, secrets } = workerData;
  const jail = storageJail(dir);
  let source, staged;
  let result;
  try {
    for (const name of [DB_NAME, `${DB_NAME}-wal`, `${DB_NAME}-shm`, target]) regular(jail, name);
    if (!regular(jail, DB_NAME) || !regular(jail, target)) throw new StoreError("MISSING");
    source = new DatabaseSync(jail.path(DB_NAME), { readOnly: true });
    source.exec("PRAGMA busy_timeout=3000; PRAGMA synchronous=FULL");
    source.prepare("VACUUM INTO ?").run(jail.path(target));
    source.close();
    source = null;
    staged = new DatabaseSync(jail.path(target), { readOnly: true });
    // Audit the exact clean candidate, never trust the source's cached policy stamp.
    assertSafeEvidence(staged, createStoragePolicy({ secrets }), evidencePolicyKey(staged, secrets), { checkWriters: false, useCache: false });
    assertSafeEvidenceBytes(jail, target, secrets);
    const info = inspectDatabase(staged);
    staged.close();
    staged = null;
    const fd = openSync(jail.path(target), constants.O_RDONLY | constants.O_NOFOLLOW);
    try { fsyncSync(fd); } finally { closeSync(fd); }
    result = { info };
  } catch (error) { result = { error: error instanceof StoreError ? error.code : "BACKUP" }; }
  finally { staged?.close(); source?.close(); }
  parentPort.postMessage(result);
}
