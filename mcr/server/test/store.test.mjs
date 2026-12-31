// Tests for storage (E-50-5, R-51-04, R-51-10): revisions, events, restart, limits.
import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";

const made = [];
const stores = [];
let dir;

function newStore(limits) {
  const store = new SnapshotStore(dir, limits);
  store.load();
  stores.push(store);
  return store;
}

const content = (n) => ({ schema_version: 1, project: "basic", marker: n });
const publishAt = (store, n, publishedAt = new Date().toISOString()) => store.publish({ content: content(n), contentHash: `hash-${n}`, publishedAt });
const event = (n) => ({ id: `ev-${n}`, kind: "log", at: "2026-10-24T12:00:00+02:00", title: `Event ${n}` });
const latestStore = () => stores.at(-1);
const snapshotRevisions = () => latestStore().db.prepare("SELECT revision FROM snapshots ORDER BY revision").all().map((row) => row.revision);
const snapshot = (revision) => JSON.parse(latestStore().db.prepare("SELECT payload FROM snapshots WHERE revision=?").get(revision).payload);
const eventLines = () => latestStore().db.prepare("SELECT payload FROM events ORDER BY seq").all().map((row) => row.payload);

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "mcr-store-"));
  made.push(dir);
});
after(() => {
  for (const store of stores) store.close();
  for (const made_dir of made) rmSync(made_dir, { recursive: true, force: true });
});

describe("Snapshots", () => {
  test("publish creates an immutable revision, a current pointer and tmp/", () => {
    const store = newStore();
    assert.equal(publishAt(store, 1, "2026-10-24T12:00:00.000Z"), true);
    assert.deepEqual(snapshotRevisions(), [1]);
    const saved = snapshot(1);
    assert.equal(saved.revision, 1);
    assert.equal(saved.content_hash, "hash-1");
    assert.equal(saved.published_at, "2026-10-24T12:00:00.000Z");
    assert.equal(saved.marker, 1);
    assert.equal(store.db.prepare("SELECT current_revision FROM store_state").get().current_revision, 1);
    assert.equal(store.current.revision, 1);
    assert.equal(existsSync(join(dir, "tmp")), true);
  });

  test("same hash creates no new revision", () => {
    const store = newStore();
    assert.equal(publishAt(store, 1), true);
    assert.equal(publishAt(store, 1), false);
    assert.equal(publishAt(store, 1), false);
    assert.deepEqual(snapshotRevisions(), [1]);
    assert.equal(store.current.revision, 1);
  });

  test("changed hash creates revision 2", () => {
    const store = newStore();
    publishAt(store, 1);
    assert.equal(publishAt(store, 2), true);
    assert.deepEqual(snapshotRevisions(), [1, 2]);
    assert.equal(store.current.revision, 2);
    assert.equal(store.db.prepare("SELECT current_revision FROM store_state").get().current_revision, 2);
  });

  test("database and companions are private; revisions reject UPDATE", () => {
    const store = newStore();
    publishAt(store, 1);
    for (const name of ["mcr.db", "mcr.db-wal", "mcr.db-shm"]) assert.equal(statSync(join(dir, name)).mode & 0o777, 0o600);
    assert.throws(() => store.db.prepare("UPDATE snapshots SET content_hash=? WHERE revision=1").run("changed"), /immutable snapshot/);
  });

  test("an existing revision is never overwritten and a collision rolls back", () => {
    const store = newStore();
    publishAt(store, 1);
    const before = snapshot(1);
    store.db.prepare("UPDATE store_state SET highest_revision=0").run();
    assert.throws(() => publishAt(store, 2), /UNIQUE/);
    assert.deepEqual(snapshot(1), before);
  });

  test("restart continues the revision and loads the last state", () => {
    const first = newStore();
    publishAt(first, 1);
    publishAt(first, 2);
    const second = newStore();
    assert.equal(second.current.revision, 2);
    assert.equal(second.highestRevision, 2);
    assert.equal(publishAt(second, 2), false, "same content after restart stays revision 2");
    assert.equal(publishAt(second, 3), true);
    assert.equal(second.current.revision, 3);
  });

  test("restart without current pointer: next revision = highest existing + 1", () => {
    const first = newStore();
    publishAt(first, 1);
    publishAt(first, 2);
    publishAt(first, 3);
    first.db.prepare("UPDATE store_state SET current_revision=NULL").run();
    const second = newStore();
    assert.equal(second.highestRevision, 3);
    assert.equal(publishAt(second, 4), true);
    assert.equal(second.current.revision, 4);
    assert.equal(snapshot(4).revision, 4);
  });

  test("no revision number is reused, even if the current snapshot is missing", () => {
    const first = newStore();
    publishAt(first, 1);
    publishAt(first, 2);
    first.db.prepare("DELETE FROM snapshots WHERE revision=2").run();
    const second = newStore();
    assert.ok(second.highestRevision >= 2, "store_state remembers the highest revision");
    publishAt(second, 5);
    assert.equal(second.current.revision, 3);
  });
});

describe("Events", () => {
  test("baseline: first addEvents only records seen identities", () => {
    const store = newStore();
    assert.equal(store.baseline, true);
    assert.deepEqual(store.addEvents([event(1), event(2)]), []);
    assert.equal(eventLines().length, 0);
    assert.deepEqual(store.events, []);
    assert.deepEqual([...store.seen], ["ev-1", "ev-2"]);
  });

  test("repeated IDs yield nothing; new IDs are appended", () => {
    const store = newStore();
    store.addEvents([event(1), event(2)]);
    assert.deepEqual(store.addEvents([event(1), event(2)]), []);
    const fresh = store.addEvents([event(1), event(3)]);
    assert.deepEqual(fresh.map((e) => e.id), ["ev-3"]);
    assert.deepEqual(eventLines().map((line) => JSON.parse(line).id), ["ev-3"]);
    assert.deepEqual(store.addEvents([event(3)]), []);
    assert.equal(eventLines().length, 1);
  });

  test("after restart seen IDs are not generated again, known events stay readable", () => {
    const first = newStore();
    first.addEvents([event(1)]);
    first.addEvents([event(2)]);
    publishAt(first, 1);
    const second = newStore();
    assert.equal(second.baseline, false);
    assert.deepEqual(second.addEvents([event(1), event(2)]), []);
    assert.equal(eventLines().length, 1);
    assert.deepEqual(second.events.map((e) => e.id), ["ev-2"]);
    assert.deepEqual(second.addEvents([event(1), event(2), event(4)]).map((e) => e.id), ["ev-4"]);
  });

  test("restart without revision but with seen identities is not a baseline", () => {
    const first = newStore();
    first.addEvents([event(1)]);
    const second = newStore();
    assert.equal(second.baseline, false);
    assert.deepEqual(second.addEvents([event(1)]), []);
    assert.deepEqual(second.addEvents([event(2)]).map((e) => e.id), ["ev-2"]);
  });

  test("rotation: maxEvents keeps the newest N", () => {
    const store = newStore({ maxEvents: 3 });
    store.addEvents([]);
    store.addEvents([1, 2, 3, 4, 5].map(event));
    assert.deepEqual(store.events.map((e) => e.id), ["ev-3", "ev-4", "ev-5"]);
    assert.deepEqual(eventLines().map((line) => JSON.parse(line).id), ["ev-3", "ev-4", "ev-5"]);
    assert.equal(store.pruned.events, 2);
    store.addEvents([event(6)]);
    assert.deepEqual(eventLines().map((line) => JSON.parse(line).id), ["ev-4", "ev-5", "ev-6"]);
    assert.equal(newStore({ maxEvents: 3 }).events.length, 3);
  });

  test("seen state is bounded to maxSeen and keeps the newest IDs", () => {
    const store = newStore({ maxSeen: 3 });
    store.addEvents([]);
    store.addEvents([1, 2, 3, 4, 5].map(event));
    assert.deepEqual([...store.seen], ["ev-3", "ev-4", "ev-5"]);
  });

  test("eventsAfter(after, limit)", () => {
    const store = newStore();
    store.addEvents([]);
    store.addEvents([1, 2, 3, 4, 5].map(event));
    assert.deepEqual(store.eventsAfter(null, 2).map((e) => e.id), ["ev-1", "ev-2"]);
    assert.deepEqual(store.eventsAfter("ev-2", 2).map((e) => e.id), ["ev-3", "ev-4"]);
    assert.deepEqual(store.eventsAfter("ev-4", 10).map((e) => e.id), ["ev-5"]);
    assert.deepEqual(store.eventsAfter("ev-5", 10), []);
    assert.deepEqual(store.eventsAfter(undefined, 100).length, 5);
  });

  test("unreadable lines in events.jsonl are skipped on load", () => {
    writeFileSync(join(dir, "events.jsonl"), `${JSON.stringify(event(1))}\n{broken\n${JSON.stringify(event(2))}\n`);
    const store = newStore();
    assert.deepEqual(store.events.map((e) => e.id), ["ev-1", "ev-2"]);
  });
});

describe("Limits for revisions", () => {
  test("maxRevisions deletes the oldest and keeps the current snapshot", () => {
    const store = newStore({ maxRevisions: 3 });
    for (let n = 1; n <= 6; n++) publishAt(store, n);
    assert.deepEqual(snapshotRevisions(), [4, 5, 6]);
    assert.equal(store.current.revision, 6);
    assert.equal(store.pruned.snapshots, 3);
  });

  test("maxRevisions 1 keeps exactly the current snapshot", () => {
    const store = newStore({ maxRevisions: 1 });
    for (let n = 1; n <= 4; n++) publishAt(store, n);
    assert.deepEqual(snapshotRevisions(), [4]);
    assert.equal(newStore({ maxRevisions: 1 }).current.revision, 4);
  });

  test("snapshots older than maxAgeDays are deleted, the current one stays despite its age", (t) => {
    const store = newStore({ maxAgeDays: 14 });
    const now = Date.now();
    const mock = t.mock.method(Date, "now", () => now - 20 * 86400000);
    publishAt(store, 1);
    publishAt(store, 2);
    store.prune(new Date(now));
    assert.deepEqual(snapshotRevisions(), [2], "the old current snapshot survives");
    mock.mock.restore();
    publishAt(store, 3);
    assert.deepEqual(snapshotRevisions(), [3]);
  });

  test("after truncation the highest revision is not reused", () => {
    const store = newStore({ maxRevisions: 1 });
    for (let n = 1; n <= 3; n++) publishAt(store, n);
    const restarted = newStore({ maxRevisions: 1 });
    publishAt(restarted, 9);
    assert.equal(restarted.current.revision, 4);
  });
});
