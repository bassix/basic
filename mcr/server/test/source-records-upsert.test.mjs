import { after, beforeEach, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";

const dirs = [];
const stores = [];
let dir;

function openStore() {
  const store = new SnapshotStore(dir);
  store.load();
  stores.push(store);
  return store;
}

const totalChanges = (store) => store.db.prepare("SELECT total_changes() AS n").get().n;
const readRecord = (store, source, kind, id) => {
  const row = store.db.prepare("SELECT source, kind, id, status, updated_at, payload FROM source_records WHERE source=? AND kind=? AND id=?").get(source, kind, id);
  return row ? { ...row } : null;
};

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcr-source-records-"));
  dirs.push(dir);
});

after(() => {
  for (const store of stores) store.close();
  for (const created of dirs) rmSync(created, { recursive: true, force: true });
});

test("insertRecord skips unchanged rows and writes changed or NULL-transitioned columns", () => {
  const store = openStore();
  const base = ["gitea", "issues", "42", "open", "2026-12-24T10:00:00Z", '{"number":42,"state":"open"}'];

  let before = totalChanges(store);
  store.write(() => store.insertRecord(base));
  assert.equal(totalChanges(store) - before, 1);
  assert.deepEqual(readRecord(store, "gitea", "issues", "42"), {
    source: "gitea",
    kind: "issues",
    id: "42",
    status: "open",
    updated_at: "2026-12-24T10:00:00Z",
    payload: '{"number":42,"state":"open"}',
  });

  // Exact same row produces no SQLite write.
  before = totalChanges(store);
  store.write(() => store.insertRecord(base));
  assert.equal(totalChanges(store) - before, 0);

  // Changed payload writes the row.
  const changedPayload = ["gitea", "issues", "42", "open", "2026-12-24T10:00:00Z", '{"number":42,"state":"open","title":"Updated"}'];
  before = totalChanges(store);
  store.write(() => store.insertRecord(changedPayload));
  assert.equal(totalChanges(store) - before, 1);
  assert.equal(readRecord(store, "gitea", "issues", "42").payload, changedPayload[5]);

  // Column becoming NULL writes the row even when other columns stay identical.
  const nullStatus = ["gitea", "issues", "42", null, "2026-12-24T10:00:00Z", changedPayload[5]];
  before = totalChanges(store);
  store.write(() => store.insertRecord(nullStatus));
  assert.equal(totalChanges(store) - before, 1);
  assert.equal(readRecord(store, "gitea", "issues", "42").status, null);

  // Repeated NULL column stays unchanged (NULL IS NOT NULL is false).
  before = totalChanges(store);
  store.write(() => store.insertRecord(nullStatus));
  assert.equal(totalChanges(store) - before, 0);

  // Second nullable column becoming NULL writes the row.
  const bothNull = ["gitea", "issues", "42", null, null, changedPayload[5]];
  before = totalChanges(store);
  store.write(() => store.insertRecord(bothNull));
  assert.equal(totalChanges(store) - before, 1);
  assert.equal(readRecord(store, "gitea", "issues", "42").updated_at, null);

  before = totalChanges(store);
  store.write(() => store.insertRecord(bothNull));
  assert.equal(totalChanges(store) - before, 0);

  // Column transitioning back from NULL to a value writes the row.
  const restoredStatus = ["gitea", "issues", "42", "closed", null, changedPayload[5]];
  before = totalChanges(store);
  store.write(() => store.insertRecord(restoredStatus));
  assert.equal(totalChanges(store) - before, 1);
  assert.equal(readRecord(store, "gitea", "issues", "42").status, "closed");
});

test("saveSources writes only changed source_records rows across repeated saves", () => {
  const store = openStore();
  const makeState = (issues) => ({
    last_success_at: "2026-12-24T10:00:00Z",
    observed_at: "2026-12-24T10:00:00Z",
    partial: false,
    data: { issues },
  });

  const initial = makeState([
    { number: 1, state: "open", updated_at: "2026-12-24T09:00:00Z", title: "One" },
    { number: 2, state: "open", updated_at: "2026-12-24T09:05:00Z", title: "Two" },
    { number: 3, state: "open", updated_at: "2026-12-24T09:10:00Z", title: "Three" },
  ]);

  let before = totalChanges(store);
  store.saveSources({ gitea: initial });
  // 1 source_states write + 3 source_records inserts.
  assert.equal(totalChanges(store) - before, 4);

  before = totalChanges(store);
  store.saveSources({ gitea: initial });
  // 1 source_states write + 0 source_records writes.
  assert.equal(totalChanges(store) - before, 1);

  const updated = makeState([
    { number: 1, state: "open", updated_at: "2026-12-24T09:00:00Z", title: "One" },
    { number: 2, state: "closed", updated_at: "2026-12-24T09:15:00Z", title: "Two" },
    { number: 3, title: "Three" },
  ]);

  before = totalChanges(store);
  store.saveSources({ gitea: updated });
  // 1 source_states write + 2 changed source_records rows (#2 updated, #3 columns became NULL).
  assert.equal(totalChanges(store) - before, 3);
  assert.equal(readRecord(store, "gitea", "issues", "1").status, "open");
  assert.equal(readRecord(store, "gitea", "issues", "2").status, "closed");
  assert.equal(readRecord(store, "gitea", "issues", "3").status, null);
  assert.equal(readRecord(store, "gitea", "issues", "3").updated_at, null);

  before = totalChanges(store);
  store.saveSources({ gitea: updated });
  assert.equal(totalChanges(store) - before, 1);
});
