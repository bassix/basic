// Regression coverage for sanitized identity collisions: masking must not silently merge immutable evidence.
import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { Collector } from "../collector.mjs";
import { createGiteaAdapter } from "../adapters/gitea.mjs";
import { backupDatabase } from "../db-tool.mjs";
import { SnapshotStore, StoreError } from "../store.mjs";

const CANARY_A = "release-canary-alpha-7101";
const CANARY_B = "release-canary-bravo-7102";
const CONFIG_VALUES = [CANARY_A, CANARY_B, "synthetic-gitea-token-7103"];
const T0 = new Date("2026-10-24T12:00:00.000Z");
const dirs = [];
const stores = [];
let dir;

function newStore(secrets = CONFIG_VALUES) {
  const store = new SnapshotStore(dir, { secrets });
  store.load();
  stores.push(store);
  return store;
}

function identityError(error) {
  return error instanceof StoreError && error.code === "IDENTITY";
}

function evidenceFingerprint() {
  const db = new DatabaseSync(join(dir, "mcr.db"), { readOnly: true });
  try {
    const rows = {
      seen: db.prepare("SELECT id FROM seen ORDER BY seq").all(),
      events: db.prepare("SELECT id,payload FROM events ORDER BY seq").all(),
      source_states: db.prepare("SELECT id,payload FROM source_states ORDER BY id").all(),
      source_records: db.prepare("SELECT source,kind,id,payload FROM source_records ORDER BY source,kind,id").all(),
      import_progress: db.prepare("SELECT name,cursor,complete,backup FROM import_progress ORDER BY name").all(),
    };
    return createHash("sha256").update(JSON.stringify(rows)).digest("hex");
  } finally { db.close(); }
}

function legacyAuditError(error) {
  return error instanceof StoreError && error.code === "EVIDENCE_UNSAFE"
    && !error.message.includes(CANARY_A) && !error.message.includes(CANARY_B);
}

function release(tag, extra = {}) {
  return { tag, name: `Release ${tag}`, draft: false, prerelease: false, published_at: "2026-10-20T12:00:00Z", ...extra };
}

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcr-evidence-identities-"));
  dirs.push(dir);
});

after(() => {
  for (const store of stores) store.close();
  for (const made of dirs) rmSync(made, { recursive: true, force: true });
});

describe("sanitized evidence identities", () => {
  test("distinct event IDs that mask to the same value fail before seen or event rows are written", () => {
    const store = newStore();
    store.addEvents([]); // Leave baseline mode so any accepted event would enter both persistence paths.
    const before = {
      seen: store.db.prepare("SELECT count(*) AS n FROM seen").get().n,
      events: store.db.prepare("SELECT count(*) AS n FROM events").get().n,
    };

    assert.throws(() => store.addEvents([
      { id: `gitea:release:${CANARY_A}`, kind: "release", at: "2026-10-20T12:00:00Z", title: "Synthetic release A" },
      { id: `gitea:release:${CANARY_B}`, kind: "release", at: "2026-10-20T12:00:00Z", title: "Synthetic release B" },
    ]), identityError);

    assert.deepEqual({
      seen: store.db.prepare("SELECT count(*) AS n FROM seen").get().n,
      events: store.db.prepare("SELECT count(*) AS n FROM events").get().n,
    }, before);
    assert.deepEqual([...store.seen], []);
    assert.deepEqual(store.events, []);
  });

  test("release source-row collisions fail without replacing a previously known source state", () => {
    const store = newStore();
    const known = {
      data: { releases: [release("v0.1.0", { name: "Known release" })] },
      last_success_at: T0.toISOString(),
      observed_at: T0.toISOString(),
    };
    store.saveSources({ gitea: known });
    const beforeState = store.db.prepare("SELECT payload FROM source_states WHERE id='gitea'").get().payload;
    const beforeRows = store.db.prepare("SELECT kind,id,payload FROM source_records WHERE source='gitea' ORDER BY kind,id").all();

    assert.throws(() => store.saveSources({
      gitea: {
        data: { releases: [release(CANARY_A), release(CANARY_B)] },
        last_success_at: "2026-10-25T12:00:00.000Z",
        observed_at: "2026-10-25T12:00:00.000Z",
      },
    }), identityError);

    assert.equal(store.db.prepare("SELECT payload FROM source_states WHERE id='gitea'").get().payload, beforeState);
    assert.deepEqual(store.db.prepare("SELECT kind,id,payload FROM source_records WHERE source='gitea' ORDER BY kind,id").all(), beforeRows);
    assert.equal(store.restoredSources.gitea.data.releases[0].tag, "v0.1.0");
    assert.deepEqual(store.db.prepare("SELECT id FROM source_records WHERE source='gitea' AND kind='releases'").all().map((row) => row.id), ["v0.1.0"]);
  });

  test("source data kind names containing a configured canary fail before replacing source state or rows", () => {
    const store = newStore();
    store.saveSources({ gitea: {
      data: { releases: [release("v0.1.0", { name: "Known release" })] },
      last_success_at: T0.toISOString(),
      observed_at: T0.toISOString(),
    } });
    const beforeState = store.db.prepare("SELECT payload FROM source_states WHERE id='gitea'").get().payload;
    const beforeRows = store.db.prepare("SELECT kind,id,payload FROM source_records WHERE source='gitea' ORDER BY kind,id").all();

    assert.throws(() => store.saveSources({ gitea: {
      data: { [`release-${CANARY_A}`]: [{ id: "public-id", state: "published" }] },
      last_success_at: "2026-10-25T12:00:00.000Z",
      observed_at: "2026-10-25T12:00:00.000Z",
    } }), identityError);

    assert.equal(store.db.prepare("SELECT payload FROM source_states WHERE id='gitea'").get().payload, beforeState);
    assert.deepEqual(store.db.prepare("SELECT kind,id,payload FROM source_records WHERE source='gitea' ORDER BY kind,id").all(), beforeRows);
    assert.equal(store.db.prepare("SELECT count(*) AS n FROM source_records WHERE source='gitea' AND kind LIKE '%release-canary%'").get().n, 0);
  });

  test("the real Gitea adapter collision becomes a visible collector failure and retains prior releases", async () => {
    const store = newStore();
    const knownData = {
      issues: [], pulls: [], releases: [release("v0.1.0", { name: "Known release" })], tags: [],
      milestones: [], runs: [], branches: { main: null, develop: null }, truncated: [],
      parts_failed: {}, pending: { status: 0, reviews: 0, comments: 0, files: 0 }, requests: 0,
    };
    store.saveSources({ gitea: { data: knownData, last_success_at: T0.toISOString(), observed_at: T0.toISOString() } });

    const fetchImpl = async (url) => {
      const path = new URL(url).pathname.replace("/api/v1/repos/synthetic/basic", "");
      if (path === "/issues" || path === "/pulls" || path === "/tags" || path === "/milestones") return Response.json([]);
      if (path === "/releases") return Response.json([release(CANARY_A), release(CANARY_B)].map((item) => ({
        tag_name: item.tag,
        name: item.name,
        draft: item.draft,
        prerelease: item.prerelease,
        published_at: item.published_at,
        target_commitish: "main",
      })));
      if (path === "/actions/runs") return Response.json({ workflow_runs: [], total_count: 0 });
      if (path === "/branches/main" || path === "/branches/develop") return Response.json({ name: path.endsWith("main") ? "main" : "develop", commit: { id: "a".repeat(40), timestamp: T0.toISOString() } });
      if (path === "/version") return Response.json({ version: "1.24.0" });
      return Response.json([]);
    };
    const adapter = createGiteaAdapter({
      gitea: { url: "https://gitea.example.test", owner: "synthetic", repo: "basic", token: CONFIG_VALUES[2], unavailableReason: null },
      fetchImpl,
    });
    const collector = new Collector({ adapters: [adapter], store, intervalS: 30, clock: () => T0 });

    await collector.runCycle("start");

    const state = collector.states.get("gitea");
    assert.equal(state.error?.code, "IDENTITY");
    assert.deepEqual(state.data.releases.map(({ tag }) => tag), ["v0.1.0"]);
    assert.deepEqual(store.restoredSources.gitea.data.releases.map(({ tag }) => tag), ["v0.1.0"]);
    assert.deepEqual(store.db.prepare("SELECT id FROM source_records WHERE source='gitea' AND kind='releases'").all().map((row) => row.id), ["v0.1.0"]);
    assert.equal(collector.view().freshness.sources.find((source) => source.id === "gitea").error.code, "IDENTITY");
  });

  test("ordinary titles mask configured canaries while numeric evidence IDs stay unchanged", () => {
    const store = newStore();
    store.addEvents([]);
    const id = "gitea:issue:7104";
    const fresh = store.addEvents([{ id, kind: "issue", issue: 7104, at: T0.toISOString(), title: `Synthetic title ${CANARY_A}` }]);

    assert.equal(fresh.length, 1);
    assert.equal(fresh[0].id, id);
    assert.equal(fresh[0].issue, 7104);
    assert.equal(fresh[0].title, "Synthetic title [REDACTED]");
    const stored = JSON.parse(store.db.prepare("SELECT payload FROM events WHERE id=?").get(id).payload);
    assert.equal(stored.id, id);
    assert.equal(stored.issue, 7104);
    assert.equal(stored.title, "Synthetic title [REDACTED]");
    assert.equal(store.db.prepare("SELECT count(*) AS n FROM seen WHERE id=?").get(id).n, 1);
  });

  test("legacy seen identities that sanitize together fail backup before any evidence or marker changes", async () => {
    const store = newStore([]);
    store.addEvents([]);
    store.addEvents([
      { id: `gitea:release:${CANARY_A}`, kind: "release", at: T0.toISOString(), title: "Synthetic legacy release A" },
      { id: `gitea:release:${CANARY_B}`, kind: "release", at: T0.toISOString(), title: "Synthetic legacy release B" },
    ]);
    store.close();
    const before = evidenceFingerprint();
    const backup = "legacy-seen-identity.db";

    await assert.rejects(async () => backupDatabase(dir, backup, { secrets: [CANARY_A, CANARY_B] }), legacyAuditError);

    assert.equal(existsSync(join(dir, backup)), false);
    assert.equal(evidenceFingerprint(), before);
  });

  test("legacy release source identities that sanitize together fail backup without rewriting source evidence", async () => {
    const store = newStore([]);
    store.saveSources({ gitea: {
      data: { releases: [release(CANARY_A), release(CANARY_B)] },
      last_success_at: T0.toISOString(),
      observed_at: T0.toISOString(),
    } });
    store.close();
    const before = evidenceFingerprint();
    const backup = "legacy-release-identity.db";

    await assert.rejects(async () => backupDatabase(dir, backup, { secrets: [CANARY_A, CANARY_B] }), legacyAuditError);

    assert.equal(existsSync(join(dir, backup)), false);
    assert.equal(evidenceFingerprint(), before);
  });

  test("legacy sources file with a configured private property name fails before a private copy or source rows", () => {
    const sourcePath = join(dir, "sources.json");
    const original = Buffer.from(JSON.stringify({
      [CANARY_A]: { data: { releases: [{ id: "public-id", tag: "v0.1.0" }] }, last_success_at: T0.toISOString() },
    }));
    writeFileSync(sourcePath, original, { mode: 0o600 });
    const store = new SnapshotStore(dir, { secrets: [CANARY_A] });
    stores.push(store);

    assert.throws(() => store.load(), (error) => error instanceof StoreError && error.code === "IDENTITY");

    assert.deepEqual(readFileSync(sourcePath), original);
    const db = new DatabaseSync(join(dir, "mcr.db"), { readOnly: true });
    try {
      assert.equal(db.prepare("SELECT count(*) AS n FROM source_states").get().n, 0);
      assert.equal(db.prepare("SELECT count(*) AS n FROM source_records").get().n, 0);
      const backup = db.prepare("SELECT backup FROM import_progress WHERE name='legacy'").get()?.backup;
      assert.equal(typeof backup, "string");
      assert.equal(existsSync(join(dir, backup, "sources.json")), false);
    } finally { db.close(); }
  });

  test("a different policy startup sees the first loader lease and can retry after it closes", () => {
    const first = new SnapshotStore(dir, { secrets: [CANARY_A] });
    stores.push(first);
    const tool = fileURLToPath(new URL("../db-tool.mjs", import.meta.url));
    const migrate = () => spawnSync(process.execPath, [tool, "migrate", dir], { encoding: "utf8" });
    const importTaskLegacy = first.tasks.importLegacy.bind(first.tasks);
    let attempt;
    first.tasks.importLegacy = () => {
      attempt = migrate();
      return importTaskLegacy();
    };

    first.load();
    first.tasks.importLegacy = importTaskLegacy;
    assert.notEqual(attempt.status, 0);
    assert.match(attempt.stderr, /WRITER_RUNNING/);
    assert.equal(first.db.prepare("SELECT count(*) AS n FROM writer_leases WHERE id=?").get(first.leaseId).n, 1);
    first.close();
    assert.equal(migrate().status, 0);
  });

  test("resuming an old-policy legacy backup revalidates identities before advancing its cursor", () => {
    const sourcePath = join(dir, "seen.json");
    const publicIds = Array.from({ length: 100 }, (_, index) => `public-seen-${String(index).padStart(3, "0")}`);
    const original = Buffer.from(JSON.stringify([...publicIds, CANARY_A, CANARY_B]));
    writeFileSync(sourcePath, original, { mode: 0o600 });

    const oldPolicy = new SnapshotStore(dir, { secrets: [] });
    stores.push(oldPolicy);
    const insertSeen = oldPolicy.insertSeen.bind(oldPolicy);
    oldPolicy.insertSeen = (id) => {
      if (id === CANARY_A) throw new StoreError("IMPORT_INTERRUPTED");
      return insertSeen(id);
    };
    assert.throws(() => oldPolicy.load(), (error) => error.code === "IMPORT_INTERRUPTED");

    const inspect = () => {
      const db = new DatabaseSync(join(dir, "mcr.db"), { readOnly: true });
      try {
        return {
          ids: db.prepare("SELECT id FROM seen ORDER BY seq").all().map((row) => row.id),
          seenProgress: db.prepare("SELECT cursor,complete FROM import_progress WHERE name='seen'").get(),
          legacy: db.prepare("SELECT backup FROM import_progress WHERE name='legacy'").get(),
          backup: db.prepare("SELECT complete FROM import_progress WHERE name='backup'").get(),
        };
      } finally { db.close(); }
    };
    const afterInterruption = inspect();
    assert.equal(afterInterruption.ids.length, 100);
    assert.equal(afterInterruption.ids.every((id, index) => id === publicIds[index]), true);
    assert.deepEqual([afterInterruption.seenProgress.cursor, afterInterruption.seenProgress.complete], [100, 0]);
    assert.equal(afterInterruption.backup.complete, 1);
    const backupPath = join(dir, afterInterruption.legacy.backup, "seen.json");
    const privateBackup = readFileSync(backupPath);
    assert.deepEqual(readFileSync(sourcePath), original);
    assert.deepEqual(privateBackup, original);

    const newPolicy = new SnapshotStore(dir, { secrets: [CANARY_A, CANARY_B] });
    stores.push(newPolicy);
    assert.throws(() => newPolicy.load(), identityError);

    const afterRejectedResume = inspect();
    assert.equal(afterRejectedResume.ids.length, 100);
    assert.equal(afterRejectedResume.ids.every((id, index) => id === publicIds[index]), true);
    assert.deepEqual([afterRejectedResume.seenProgress.cursor, afterRejectedResume.seenProgress.complete], [100, 0]);
    assert.equal(afterRejectedResume.backup.complete, 1);
    assert.deepEqual(readFileSync(sourcePath), original);
    assert.deepEqual(readFileSync(backupPath), privateBackup);
  });
});
