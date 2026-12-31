// Public-path tests for startup, backup and configuration-change evidence audits.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdtempSync, rmSync } from "node:fs";
import { spawnSync } from "node:child_process";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { SnapshotStore, StoreError } from "../store.mjs";
import { backupDatabase, restoreDatabase } from "../db-tool.mjs";

const CANARY_A = "synthetic-opaque-canary-643-a";
const CANARY_B = "synthetic-opaque-canary-643-b";
const dirs = [];
const stores = [];

function newDirectory(prefix) {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
}

function openStore(dir, configValues = []) {
  const store = new SnapshotStore(dir, { secrets: configValues });
  store.load();
  stores.push(store);
  return store;
}

function evidenceFingerprint(dir) {
  const db = new DatabaseSync(join(dir, "mcr.db"), { readOnly: true });
  try {
    const rows = {
      snapshots: db.prepare("SELECT revision,content_hash,published_at,payload FROM snapshots ORDER BY revision").all(),
      snapshot_sources: db.prepare("SELECT revision,source,status,error FROM snapshot_sources ORDER BY revision,source").all(),
      events: db.prepare("SELECT id,source,kind,at,issue,title,payload FROM events ORDER BY seq").all(),
      seen: db.prepare("SELECT id FROM seen ORDER BY seq").all(),
      source_states: db.prepare("SELECT id,last_success_at,observed_at,partial,payload FROM source_states ORDER BY id").all(),
      source_records: db.prepare("SELECT source,kind,id,status,updated_at,payload FROM source_records ORDER BY source,kind,id").all(),
      history: db.prepare("SELECT revision,published_at,summary FROM history ORDER BY revision").all(),
      history_values: db.prepare("SELECT revision,metric,agent,value FROM history_values ORDER BY revision,metric,agent").all(),
    };
    return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  } finally { db.close(); }
}

function seedOpaqueEvidence(dir) {
  const store = openStore(dir);
  store.addEvents([]);
  store.addEvents([{ id: "synthetic-event-643", kind: "log", at: "2026-10-24T12:00:00Z", issue: 643, title: `Synthetic opaque value ${CANARY_A}` }]);
  store.saveSources({ synthetic: {
    data: { items: [{ id: "row-643", title: `Synthetic source value ${CANARY_A}` }] },
    last_success_at: "2026-10-24T12:00:00.000Z",
    observed_at: "2026-10-24T12:00:00.000Z",
  } });
  store.publish({
    content: { schema_version: 1, marker: `Synthetic snapshot value ${CANARY_A}` },
    contentHash: "synthetic-audit-snapshot-643",
    publishedAt: "2026-10-24T12:00:00.000Z",
  });
  store.close();
}

function isUnsafe(error) {
  return error instanceof StoreError && error.code === "EVIDENCE_UNSAFE" && !error.message.includes(CANARY_A);
}

after(() => {
  for (const store of stores) store.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("evidence policy audit", () => {
  test("unsafe existing evidence blocks startup and both backup paths without changing rows or copying a backup", async () => {
    const dir = newDirectory("mcr-evidence-audit-unsafe-");
    seedOpaqueEvidence(dir);
    const before = evidenceFingerprint(dir);

    assert.throws(() => openStore(dir, [CANARY_A]), isUnsafe);
    assert.equal(evidenceFingerprint(dir), before);

    await assert.rejects(async () => backupDatabase(dir, "unsafe-api-backup.db", { secrets: [CANARY_A] }), isUnsafe);
    assert.equal(existsSync(join(dir, "unsafe-api-backup.db")), false);

    const projectRoot = newDirectory("mcr-evidence-audit-root-");
    const cli = spawnSync(process.execPath, [
      fileURLToPath(new URL("../db-tool.mjs", import.meta.url)),
      "backup", dir, "unsafe-cli-backup.db",
    ], {
      encoding: "utf8",
      env: { ...process.env, MCR_PROJECT_ROOT: projectRoot, MCR_GITEA_TOKEN: CANARY_A, GITEA_TOKEN_CLAUDE: "" },
    });
    assert.equal(cli.status, 1);
    assert.equal((cli.stderr ?? "").includes("EVIDENCE_UNSAFE"), true);
    assert.equal((cli.stdout ?? "").includes(CANARY_A), false);
    assert.equal((cli.stderr ?? "").includes(CANARY_A), false);
    assert.equal(existsSync(join(dir, "unsafe-cli-backup.db")), false);
    assert.equal(evidenceFingerprint(dir), before);
  });

  test("a safe legacy store can be audited and written, then a changed policy reaudits old data", () => {
    const dir = newDirectory("mcr-evidence-audit-config-");
    const legacy = openStore(dir);
    legacy.addEvents([]);
    legacy.addEvents([{ id: "legacy-event-643", kind: "log", at: "2026-10-24T12:00:00Z", title: "Ordinary synthetic evidence" }]);
    legacy.close();

    const audited = openStore(dir, [CANARY_B]);
    audited.addEvents([{ id: "written-under-prior-policy-643", kind: "log", at: "2026-10-25T12:00:00Z", title: `Synthetic value ${CANARY_A}` }]);
    audited.close();
    const beforeChangedPolicy = evidenceFingerprint(dir);

    assert.throws(() => openStore(dir, [CANARY_A]), isUnsafe);
    assert.equal(evidenceFingerprint(dir), beforeChangedPolicy);
  });

  test("restore rejects an unsafe old private copy without replacing its current target", () => {
    const sourceDir = newDirectory("mcr-evidence-audit-restore-source-");
    seedOpaqueEvidence(sourceDir);
    const sourceBefore = evidenceFingerprint(sourceDir);

    const targetDir = newDirectory("mcr-evidence-audit-restore-target-");
    const target = openStore(targetDir);
    target.addEvents([]);
    target.addEvents([{ id: "target-event-643", kind: "log", at: "2026-10-26T12:00:00Z", issue: 643, title: "Keep the target evidence" }]);
    target.publish({
      content: { schema_version: 1, marker: "Target evidence remains" },
      contentHash: "synthetic-target-643",
      publishedAt: "2026-10-26T12:00:00.000Z",
    });
    target.close();
    const targetBefore = evidenceFingerprint(targetDir);

    const unsafeCopy = join(targetDir, "unsafe.db");
    copyFileSync(join(sourceDir, "mcr.db"), unsafeCopy);
    assert.throws(() => restoreDatabase(targetDir, "unsafe.db", { secrets: [CANARY_A] }), isUnsafe);

    assert.equal(evidenceFingerprint(targetDir), targetBefore);
    assert.equal(evidenceFingerprint(sourceDir), sourceBefore);
    assert.equal(existsSync(unsafeCopy), true);
  });
});
