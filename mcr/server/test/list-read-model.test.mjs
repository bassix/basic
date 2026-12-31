import assert from "node:assert/strict";
import { test } from "node:test";
import { DatabaseSync } from "node:sqlite";
import { setImmediate as yieldTurn } from "node:timers/promises";
import { ListReadModel } from "../list-read-model.mjs";

const AT = "2026-11-07T07:00:00Z";
const issue = (number, title = `Issue ${number}`) => ({ number, title, state: "open", created_at: AT, updated_at: AT });
const snapshot = (revision, issues = [], extra = {}) => ({ revision, published_at: AT,
  sources: [{ id: "gitea", status: "fresh" }, { id: "ailog", status: "fresh" }],
  objects: { log_events: [], log_events_total: 0, gitea: { issues, pulls: [], releases: [], runs: [], ...extra } } });
function fixture(t) {
  const db = new DatabaseSync(":memory:");
  db.exec("CREATE TABLE source_records(id TEXT); INSERT INTO source_records VALUES('historical-only'); PRAGMA user_version=17");
  let valid = true, checks = 0;
  const store = { db, checkLayout() { checks += 1; if (!valid) throw new Error("PRIVATE-FS-PATH"); } };
  const model = new ListReadModel(store);
  t.after(() => { model.close(); db.close(); });
  return { db, model, checks: () => checks, invalidate: () => { valid = false; } };
}
const params = (text = "") => new URLSearchParams(text);

test("lists distinguish unbuilt from complete empty; preserve persistent schema and historical evidence", async (t) => {
  const { db, model } = fixture(t);
  const before = model.query("issues", params());
  assert.equal(before.available, false);
  assert.equal(before.quality.complete, false);
  await model.offer(snapshot(1));
  const result = model.query("issues", params());
  assert.equal(result.available, true);
  assert.equal(result.quality.complete, true);
  assert.equal(result.total, 0);
  assert.equal(result.revision, 1);
  assert.equal(result.building, false);
  assert.equal(db.prepare("PRAGMA user_version").get().user_version, 17);
  assert.deepEqual(db.prepare("SELECT id FROM source_records").all().map((row) => row.id), ["historical-only"]);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM sqlite_master WHERE name LIKE 'mcr_read_%'").get().n, 0);
});

test("builds yield, keep the previous generation coherent and remove absent current members", async (t) => {
  const { model, db } = fixture(t);
  await model.offer(snapshot(1, [issue(1, "Original")]));
  const building = model.offer(snapshot(2, Array.from({ length: 650 }, (_, n) => issue(n + 2))));
  assert.equal(model.query("issues", params()).revision, 1);
  await yieldTurn();
  const during = model.query("issues", params());
  assert.equal(during.revision, 1);
  assert.equal(during.total, 1);
  assert.equal(during.building, true);
  assert.equal(db.prepare("SELECT COUNT(*) AS n FROM temp.mcr_read_records WHERE epoch=2").get().n, 100);
  await building;
  const after = model.query("issues", params("page=100&size=50"));
  assert.equal(after.revision, 2);
  assert.equal(after.total, 650);
  assert.equal(after.page, 13);
  assert.equal(after.items.length, 50);
  assert.equal(model.query("issues", params("q=Original")).matching, 0);
  assert.equal(db.prepare("SELECT COUNT(DISTINCT epoch) AS n FROM temp.mcr_read_records").get().n, 1);
});

test("queued revisions settle on the latest snapshot with no mixed identity or persistent writes", async (t) => {
  const { model } = fixture(t);
  const running = model.offer(snapshot(1, [issue(1)]));
  model.offer(snapshot(2, [issue(2)]));
  model.offer(snapshot(3, [issue(3)]));
  model.offer(snapshot(2, [issue(2)]));
  await running;
  assert.equal(model.query("issues", params()).revision, 3);
  assert.deepEqual(model.query("issues", params()).items.map((row) => row.number), [3]);
});

test("repeated offers do not rebuild the same immutable revision", async (t) => {
  const { model } = fixture(t);
  const value = snapshot(1, Array.from({ length: 150 }, (_, n) => issue(n + 1)));
  const running = model.offer(value);
  await yieldTurn();
  model.offer(value);
  await running;
  assert.equal(model.epoch, 1);
  await model.offer(value);
  assert.equal(model.epoch, 1);
});

test("duplicates, invalid rows and incomplete fetches never produce a complete count claim", async (t) => {
  const { model } = fixture(t);
  await model.offer(snapshot(1, [issue(1), issue(1), issue(-2)], { truncated: ["issues"] }));
  const result = model.query("issues", params());
  assert.equal(result.total, 1);
  assert.equal(result.quality.complete, false);
  assert.equal(result.quality.duplicates, 1);
  assert.equal(result.quality.omitted, 1);
  assert.ok(result.quality.causes.includes("Gitea issues pagination incomplete"));
});

test("search finds the full source title even when the display excerpt is shortened", async (t) => {
  const { model } = fixture(t);
  await model.offer(snapshot(1, [issue(1, `${"x".repeat(270)}needle`)]));
  const result = model.query("issues", params("q=needle"));
  assert.equal(result.matching, 1);
  assert.equal(result.items[0].truncated, true);
  assert.equal(result.items[0].title.includes("needle"), false);
});

test("stale approved review observations cannot become current success in the queried row", async (t) => {
  const { model } = fixture(t);
  await model.offer(snapshot(1, [], { pulls: [{ ...issue(11), head_sha: "a".repeat(40),
    review: { state: "approved", outdated: true }, reviews_reason: "Review refresh pending",
    status: { state: "red" }, status_outdated: true, status_reason: "Status refresh pending" }] }));
  const result = model.query("pulls", params());
  assert.equal(result.items[0].review, null);
  assert.equal(result.items[0].review_reason, "Review refresh pending");
  assert.equal(result.items[0].check, null);
  assert.equal(result.items[0].check_reason, "Status refresh pending");
});

test("failed generation preserves prior results, emits a fixed cause and can retry", async (t) => {
  const { model } = fixture(t);
  await model.offer(snapshot(1, [issue(1)]));
  const broken = snapshot(2);
  Object.defineProperty(broken.objects.gitea, "issues", { get() { throw new Error("PRIVATE-FS-PATH"); } });
  await model.offer(broken);
  const result = model.query("issues", params());
  assert.equal(result.revision, 1);
  assert.equal(result.total, 1);
  assert.equal(result.cause, "Current list projection could not be built");
  assert.equal(JSON.stringify(result).includes("PRIVATE-FS-PATH"), false);
  await model.offer(snapshot(2, [issue(2)]));
  assert.equal(model.query("issues", params()).revision, 2);
  assert.equal(model.query("issues", params()).cause, null);
});

test("layout is guarded during builds and queries; shutdown cancels suspended DB work", async (t) => {
  const { model, invalidate, checks } = fixture(t);
  const running = model.offer(snapshot(1, Array.from({ length: 500 }, (_, n) => issue(n + 1))));
  await yieldTurn();
  assert.ok(checks() >= 2);
  invalidate();
  await running;
  assert.equal(model.failure, "Current list projection could not be built");
  assert.throws(() => model.query("issues", params()));
  model.close();
});

test("closing while a build is suspended allows immediate store shutdown without late access", async () => {
  const db = new DatabaseSync(":memory:");
  const model = new ListReadModel({ db, checkLayout() {} });
  const running = model.offer(snapshot(1, [issue(1)]));
  model.close();
  db.close();
  await running;
  await model.offer(snapshot(2));
  assert.equal(model.current, null);
});
