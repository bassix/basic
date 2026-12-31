// Tests for incremental in-memory updates in SnapshotStore (#2761).
import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";

const SECRET = "canary2761secretvalue";
const made = [];
const stores = [];
let dir;

function openStore(targetDir = dir, options = {}) {
  const store = new SnapshotStore(targetDir, options);
  store.load();
  stores.push(store);
  return store;
}

function copyStoreDir(sourceDir) {
  const copyDir = mkdtempSync(join(tmpdir(), "mcr-store-refresh-copy-"));
  made.push(copyDir);
  for (const name of ["mcr.db", "mcr.db-wal"]) {
    const from = join(sourceDir, name);
    if (!existsSync(from)) continue;
    const to = join(copyDir, name);
    copyFileSync(from, to);
    chmodSync(to, 0o600);
  }
  return copyDir;
}

function storeState(store) {
  return {
    current: store.current,
    highestRevision: store.highestRevision,
    events: store.events,
    seen: store.seen,
    restoredSources: store.restoredSources,
    history: store.history,
    eventsRotatedTotal: store.eventsRotatedTotal,
  };
}

function assertMatchesReopened(store, options, label) {
  const copyDir = copyStoreDir(store.dataDir);
  const fresh = new SnapshotStore(copyDir, options);
  fresh.load();
  try {
    assert.deepEqual(storeState(store), storeState(fresh), label);
    assert.deepEqual([...store.seen], [...fresh.seen], `${label} (seen order)`);
  } finally {
    fresh.close();
  }
}

const totalChanges = (store) => store.db.prepare("SELECT total_changes() AS n").get().n;
const makeEvent = (n, extra = {}) => ({
  id: `ev-${n}`,
  kind: "log",
  at: `2026-10-24T12:00:0${n % 10}.000Z`,
  title: `Event ${n}`,
  ...extra,
});
const makeSummary = (n) => ({
  prompts: n * 10,
  log_events: n * 20,
  merges: n,
  reviews: n + 1,
  tokens: { claude: n * 100, codex: n * 50 },
});

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcr-store-refresh-"));
  made.push(dir);
});

after(() => {
  for (const store of stores) store.close();
  for (const madeDir of made) rmSync(madeDir, { recursive: true, force: true });
});

describe("Incremental refresh parity with a freshly opened store", () => {
  test("every step matches a freshly opened store on a copy of the directory", () => {
    const options = { maxRevisions: 4, maxAgeDays: 14, maxEvents: 3, maxSeen: 4, secrets: [SECRET] };
    const store = openStore(dir, options);
    assertMatchesReopened(store, options, "after load");

    // 1. publish changed with summary (and an undefined property dropped by JSON serialization)
    assert.equal(
      store.publish({
        content: {
          schema_version: 1,
          project: "basic",
          marker: 1,
          omitted: undefined,
          sources: [{ id: "git", status: "fresh", error: null }],
          summary: makeSummary(1),
        },
        contentHash: "hash-1",
        publishedAt: "2026-10-24T12:00:00.000Z",
      }),
      true,
    );
    assert.equal("omitted" in store.current, false);
    assertMatchesReopened(store, options, "after publish changed with summary");

    // 2. publish unchanged
    assert.equal(
      store.publish({
        content: { schema_version: 1, project: "basic", marker: 1 },
        contentHash: "hash-1",
        publishedAt: "2026-10-24T12:01:00.000Z",
      }),
      false,
    );
    assertMatchesReopened(store, options, "after publish unchanged");

    // 3. publish changed without summary (history untouched)
    assert.equal(
      store.publish({
        content: { schema_version: 1, project: "basic", marker: 2 },
        contentHash: "hash-2",
        publishedAt: "2026-10-24T12:02:00.000Z",
      }),
      true,
    );
    assertMatchesReopened(store, options, "after publish changed without summary");

    // 4. publish changed with summary (second history row, then coalesced by a third within 5 min)
    assert.equal(
      store.publish({
        content: { schema_version: 1, project: "basic", marker: 3, summary: makeSummary(3) },
        contentHash: "hash-3",
        publishedAt: "2026-10-24T12:03:00.000Z",
      }),
      true,
    );
    assertMatchesReopened(store, options, "after second history row");

    assert.equal(
      store.publish({
        content: { schema_version: 1, project: "basic", marker: 4, summary: makeSummary(4) },
        contentHash: "hash-4",
        publishedAt: "2026-10-24T12:04:00.000Z",
      }),
      true,
    );
    assert.deepEqual(store.history.map((row) => row.revision), [1, 4]);
    assertMatchesReopened(store, options, "after history coalesce delete and insert");

    // 5. addEvents: baseline, then new, known and mixed ids
    assert.equal(store.baseline, true);
    assert.deepEqual(store.addEvents([makeEvent(0)]), []);
    assert.equal(store.baseline, false);
    assertMatchesReopened(store, options, "after addEvents baseline");

    assert.deepEqual(
      store.addEvents([makeEvent(1), makeEvent(2)]).map((e) => e.id),
      ["ev-1", "ev-2"],
    );
    assertMatchesReopened(store, options, "after addEvents with new ids");

    assert.deepEqual(store.addEvents([makeEvent(0), makeEvent(1), makeEvent(2)]), []);
    assertMatchesReopened(store, options, "after addEvents with known ids only");

    // Mixed ids that also trigger events and seen rotation
    assert.deepEqual(
      store.addEvents([makeEvent(2), makeEvent(3), makeEvent(4), makeEvent(5)]).map((e) => e.id),
      ["ev-3", "ev-4", "ev-5"],
    );
    assert.equal(store.eventsRotatedTotal, 2);
    assertMatchesReopened(store, options, "after addEvents with mixed ids and rotation");

    // 6. saveSources with data
    store.saveSources({
      git: {
        data: { head: "abc1234", branch: "main", extra: undefined },
        partial: false,
        notes: [],
        last_success_at: "2026-10-24T12:04:00.000Z",
        observed_at: "2026-10-24T12:04:00.000Z",
      },
      gitea: {
        data: { pulls: [{ id: 10, state: "open", updated_at: "2026-10-24T12:00:00.000Z" }] },
        partial: false,
        notes: ["ok"],
        last_success_at: "2026-10-24T12:04:00.000Z",
        observed_at: "2026-10-24T12:04:00.000Z",
      },
    });
    assert.equal("extra" in store.restoredSources.git.data, false);
    assertMatchesReopened(store, options, "after saveSources with data");

    // 7. saveSources with data null on an existing source (keeps old data) and a new source (stays null)
    store.saveSources({
      gitea: {
        data: null,
        partial: true,
        notes: ["fallback"],
        last_success_at: "2026-10-24T12:04:00.000Z",
        observed_at: "2026-10-24T12:05:00.000Z",
      },
      stats: {
        data: null,
        partial: false,
        notes: [],
        last_success_at: "2026-10-24T12:05:00.000Z",
        observed_at: "2026-10-24T12:05:00.000Z",
      },
    });
    assert.deepEqual(store.restoredSources.gitea.data, {
      pulls: [{ id: 10, state: "open", updated_at: "2026-10-24T12:00:00.000Z" }],
    });
    assert.equal(store.restoredSources.stats.data, null);
    assertMatchesReopened(store, options, "after saveSources with data null");

    // 8. prune old revisions while keeping the current revision
    store.prune(new Date(Date.now() + 20 * 86400000));
    assert.deepEqual(
      store.db.prepare("SELECT revision FROM snapshots ORDER BY revision").all().map((row) => row.revision),
      [4],
    );
    assertMatchesReopened(store, options, "after prune");
  });

  test("seen rotation: an id rotated out of seen is accepted again as today", () => {
    const options = { maxEvents: 3, maxSeen: 3 };
    const store = openStore(dir, options);
    store.addEvents([]);
    store.addEvents([1, 2, 3, 4, 5].map((n) => makeEvent(n)));
    assert.deepEqual([...store.seen], ["ev-3", "ev-4", "ev-5"]);

    const replayed = store.addEvents([makeEvent(1)]);
    assert.deepEqual(replayed.map((e) => e.id), ["ev-1"]);
    assert.deepEqual([...store.seen], ["ev-4", "ev-5", "ev-1"]);
    assert.deepEqual(store.events.map((e) => e.id), ["ev-4", "ev-5", "ev-1"]);
    assertMatchesReopened(store, options, "after replaying id rotated out of seen");
  });
});

describe("No-op paths avoid database writes and still check layout", () => {
  test("publish with unchanged hash and addEvents with known ids only do not change total_changes()", () => {
    const store = openStore(dir);
    assert.equal(store.baseline, true);

    // Empty addEvents on baseline writes nothing and clears baseline
    const beforeBaseline = totalChanges(store);
    assert.deepEqual(store.addEvents([]), []);
    assert.equal(store.baseline, false);
    assert.equal(totalChanges(store), beforeBaseline);

    // Publish once, then repeat with unchanged hash
    assert.equal(
      store.publish({
        content: { schema_version: 1, project: "basic", marker: 1, summary: makeSummary(1) },
        contentHash: "same-hash",
        publishedAt: "2026-10-24T12:00:00.000Z",
      }),
      true,
    );
    const beforeUnchangedPublish = totalChanges(store);
    assert.equal(
      store.publish({
        content: { schema_version: 1, project: "basic", marker: 1, summary: makeSummary(1) },
        contentHash: "same-hash",
        publishedAt: "2026-10-24T12:05:00.000Z",
      }),
      false,
    );
    assert.equal(totalChanges(store), beforeUnchangedPublish);

    // Add events once, then repeat with known ids only
    assert.equal(store.addEvents([makeEvent(1), makeEvent(2)]).length, 2);
    const beforeKnownEvents = totalChanges(store);
    assert.deepEqual(store.addEvents([makeEvent(1), makeEvent(2)]), []);
    assert.equal(totalChanges(store), beforeKnownEvents);
  });

  test("checkLayout() is still called on no-op publish, addEvents and saveSources", () => {
    const store = openStore(dir);
    store.publish({
      content: { schema_version: 1, project: "basic", marker: 1 },
      contentHash: "lock-hash",
      publishedAt: "2026-10-24T12:00:00.000Z",
    });
    store.addEvents([makeEvent(1)]);

    const lockPath = join(dir, "maintenance.lock");
    writeFileSync(lockPath, "1", { mode: 0o600 });
    try {
      assert.throws(
        () => store.publish({ content: { schema_version: 1, project: "basic", marker: 1 }, contentHash: "lock-hash", publishedAt: "2026-10-24T12:01:00.000Z" }),
        { code: "MAINTENANCE" },
      );
      assert.throws(() => store.addEvents([makeEvent(1)]), { code: "MAINTENANCE" });
      assert.throws(() => store.saveSources({}), { code: "MAINTENANCE" });
    } finally {
      rmSync(lockPath, { force: true });
    }
  });

  test("addEvents checks every raw.id type before dropping known ids", () => {
    const store = openStore(dir);
    store.addEvents([]);
    store.addEvents([makeEvent(1)]);
    const before = totalChanges(store);
    assert.throws(() => store.addEvents([makeEvent(1), { id: 42, title: "bad" }]), { code: "IDENTITY" });
    assert.throws(() => store.addEvents([makeEvent(1), { id: "", title: "empty" }]), { code: "IDENTITY" });
    assert.equal(totalChanges(store), before);
  });
});

describe("Masking behavior and single-pass sanitization", () => {
  test("an event with a credential in its title is masked in the table and in memory", () => {
    const options = { secrets: [SECRET] };
    const store = openStore(dir, options);
    store.addEvents([]);

    const fresh = store.addEvents([
      makeEvent(1, { title: `Deploy failed with ${SECRET} and password=supersecretvalue` }),
    ]);
    assert.equal(fresh.length, 1);
    assert.equal(fresh[0].title.includes(SECRET), false);
    assert.equal(fresh[0].title.includes("supersecretvalue"), false);
    assert.ok(fresh[0].title.includes("[REDACTED]"));

    assert.equal(store.events.length, 1);
    assert.equal(store.events[0].title, fresh[0].title);

    const row = store.db.prepare("SELECT title, payload FROM events WHERE id=?").get("ev-1");
    assert.equal(row.title.includes(SECRET), false);
    assert.equal(row.title.includes("supersecretvalue"), false);
    assert.ok(row.title.includes("[REDACTED]"));
    assert.equal(row.payload.includes(SECRET), false);
    assert.equal(row.payload.includes("supersecretvalue"), false);
    assert.equal(JSON.parse(row.payload).title, store.events[0].title);

    assertMatchesReopened(store, options, "after masked event");
  });

  test("publish masks the snapshot once, while insertSnapshot still masks raw imports", () => {
    const options = { secrets: [SECRET] };
    const store = openStore(dir, options);
    let safeSourceCalls = 0;
    const originalSafeSource = store.safeSource.bind(store);
    store.safeSource = (value) => {
      safeSourceCalls += 1;
      return originalSafeSource(value);
    };

    assert.equal(
      store.publish({
        content: {
          schema_version: 1,
          project: "basic",
          note: `secret=${SECRET}`,
          sources: [{ id: "git", status: "fresh", error: null }],
          summary: makeSummary(1),
        },
        contentHash: "masked-once-hash",
        publishedAt: "2026-10-24T12:00:00.000Z",
      }),
      true,
    );
    assert.equal(safeSourceCalls, 1, "publish masks the snapshot exactly once");
    assert.equal(store.current.note.includes(SECRET), false);

    safeSourceCalls = 0;
    assert.equal(
      store.publish({
        content: { schema_version: 1, project: "basic", note: `secret=${SECRET}` },
        contentHash: "masked-once-hash",
        publishedAt: "2026-10-24T12:01:00.000Z",
      }),
      false,
    );
    assert.equal(safeSourceCalls, 0, "unchanged publish does not mask");

    // Direct import-mode insertSnapshot with raw data still masks
    safeSourceCalls = 0;
    store.write(() => {
      store.insertSnapshot(
        {
          revision: 99,
          content_hash: "raw-import-hash",
          published_at: "2026-10-24T12:02:00.000Z",
          note: `imported ${SECRET}`,
          password: SECRET,
        },
        Date.now(),
        true,
      );
    });
    assert.equal(safeSourceCalls, 1, "importing insertSnapshot still masks raw data");
    const importedRow = store.db.prepare("SELECT payload FROM snapshots WHERE revision=99").get();
    assert.equal(importedRow.payload.includes(SECRET), false);
    assert.equal(JSON.parse(importedRow.payload).password, "[REDACTED]");

    // addEvents skips masking for already-seen ids and masks only unseen ones once
    store.addEvents([]);
    safeSourceCalls = 0;
    store.addEvents([makeEvent(1)]);
    assert.equal(safeSourceCalls, 1, "new event is masked once");

    safeSourceCalls = 0;
    assert.deepEqual(store.addEvents([makeEvent(1)]), []);
    assert.equal(safeSourceCalls, 0, "known event is dropped before safeSource()");

    safeSourceCalls = 0;
    assert.deepEqual(store.addEvents([makeEvent(1), makeEvent(2)]).map((e) => e.id), ["ev-2"]);
    assert.equal(safeSourceCalls, 1, "only the unseen event in a mixed batch is masked");
  });

  test("legacy file import still masks snapshot files", () => {
    const legacyDir = mkdtempSync(join(tmpdir(), "mcr-store-refresh-legacy-"));
    made.push(legacyDir);
    mkdirSync(join(legacyDir, "snapshots"), { recursive: true, mode: 0o700 });
    writeFileSync(
      join(legacyDir, "snapshots", "1.json"),
      JSON.stringify({
        revision: 1,
        content_hash: "legacy-hash-1",
        published_at: "2026-10-24T12:00:00.000Z",
        note: `legacy ${SECRET}`,
      }),
      { mode: 0o600 },
    );
    writeFileSync(join(legacyDir, "latest.json"), JSON.stringify({ revision: 1 }), { mode: 0o600 });

    const store = openStore(legacyDir, { secrets: [SECRET] });
    assert.equal(store.current.revision, 1);
    assert.equal(store.current.note.includes(SECRET), false);
    assert.ok(store.current.note.includes("[REDACTED]"));
    const row = store.db.prepare("SELECT payload FROM snapshots WHERE revision=1").get();
    assert.equal(row.payload.includes(SECRET), false);
  });
});
