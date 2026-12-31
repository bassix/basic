import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { parseListQuery, queryList } from "../list-query.mjs";

let db;
function add({ epoch = 1, kind = "issues", id, number = 0, status = "open", title = "", atMs = 0, category = "", actor = "", source = "", payload = { id } }) {
  db.prepare("INSERT INTO mcr_read_records (epoch,kind,id,number,status,title,at_ms,at,category,actor,source,payload) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)")
    .run(epoch, kind, id, number, status, title, atMs, new Date(atMs).toISOString(), category, actor, source, JSON.stringify(payload));
}

before(() => {
  db = new DatabaseSync(":memory:");
  db.exec(`CREATE TEMP TABLE mcr_read_records (
    epoch INTEGER, kind TEXT, id TEXT, number INTEGER, status TEXT, title TEXT, at_ms INTEGER, at TEXT,
    category TEXT, actor TEXT, source TEXT, payload TEXT NOT NULL, PRIMARY KEY(epoch,kind,id)
  )`);
  add({ id: "i1", number: 1, title: "Alpha", atMs: 100, payload: { id: "i1", title: "Alpha" } });
  add({ id: "i2", number: 2, title: "Beta", status: "closed", atMs: 300, payload: { id: "i2", title: "Beta" } });
  add({ id: "i3", number: 3, title: "Alpha % literal", atMs: 200, payload: { id: "i3", title: "Alpha % literal" } });
  add({ id: "p1", kind: "pulls", number: 4, title: "Merged", status: "merged", atMs: 150 });
  add({ id: "s1", kind: "signals", title: "Build failure", atMs: 400, category: "ci", actor: "gitea", source: "gitea" });
  add({ id: "s2", kind: "signals", title: "Review note", atMs: 300, category: "review", actor: "claude", source: "ailog" });
  add({ id: "s3", kind: "signals", title: "Build passed", atMs: 200, category: "ci", actor: "gitea", source: "gitea" });
  add({ epoch: 2, id: "other-epoch", title: "Alpha", atMs: 500 });
});
after(() => db.close());

const parse = (kind, value = "") => parseListQuery(kind, new URLSearchParams(value));

describe("list query parsing", () => {
  test("defaults, max page size and bounded pagination", () => {
    assert.deepEqual(parse("issues"), { q: "", page: 1, size: 20, sort: "updated", direction: "desc", state: [] });
    assert.deepEqual(parse("signals", "page=1000000&size=100"), { q: "", page: 1000000, size: 100, sort: "updated", direction: "desc", category: "all", actor: "all", source: "all" });
  });

  test("rejects unknown, duplicate single, invalid, oversized and unsupported parameters with one fixed error", () => {
    for (const [kind, value] of [
      ["issues", "unknown=x"], ["issues", "q=a&q=b"], ["issues", "page=0"], ["issues", "page=1000001"],
      ["issues", "size=101"], ["issues", "sort=payload"], ["issues", "direction=desc;drop"],
      ["signals", "sort=number"], ["signals", "state=open"], ["signals", `q=${"x".repeat(121)}`], ["signals", "q=%0A"],
      ["signals", "category=review&category=ci"], ["signals", "actor=admin"], ["signals", "source=other"],
    ]) {
      assert.throws(() => parse(kind, value), (error) => error.code === "QUERY_PARAMETER" && error.message === "Invalid query parameters" && !error.message.includes(value));
    }
    assert.throws(() => parse("unknown"), { code: "QUERY_PARAMETER" });
  });

  test("allows repeated state as an OR filter and rejects invalid repeated values", () => {
    assert.deepEqual(parse("issues", "state=open&state=closed&state=open").state, ["open", "closed"]);
    assert.throws(() => parse("pulls", "state=deleted"), { code: "QUERY_PARAMETER" });
  });
});

describe("SQLite list queries", () => {
  test("applies state and literal title search before count and pagination, then clamps page", () => {
    const query = parse("issues", "q=Alpha&state=open&size=1&page=99&sort=number&direction=asc");
    const result = queryList(db, 1, "issues", query);
    assert.equal(result.total, 3);
    assert.equal(result.matching, 2);
    assert.equal(result.pages, 2);
    assert.equal(result.page, 2);
    assert.deepEqual(result.items, [{ id: "i3", title: "Alpha % literal" }]);
    assert.deepEqual(Object.keys(result), ["matching", "total", "pages", "page", "size", "query", "items"]);
  });

  test("combines signal filters and optional exact issue number with title search", () => {
    const filtered = queryList(db, 1, "signals", parse("signals", "category=ci&actor=gitea&source=gitea"));
    assert.equal(filtered.total, 3);
    assert.equal(filtered.matching, 2);
    assert.deepEqual(filtered.items.map(({ id }) => id), ["s1", "s3"]);
    const number = queryList(db, 1, "issues", parse("issues", "q=%232"));
    assert.deepEqual(number.items, [{ id: "i2", title: "Beta" }]);
  });

  test("escapes LIKE wildcards and binds injection-like text as data", () => {
    const literalPercent = queryList(db, 1, "issues", parse("issues", "q=%25"));
    assert.deepEqual(literalPercent.items.map(({ id }) => id), ["i3"]);
    const injection = queryList(db, 1, "issues", parse("issues", "q=%27%20OR%201%3D1%20--"));
    assert.equal(injection.matching, 0);
    assert.equal(db.prepare("SELECT COUNT(*) AS count FROM mcr_read_records").get().count, 8);
    add({ epoch: 3, id: "underscore", title: "under_score" });
    add({ epoch: 3, id: "underscore-other", title: "underXscore" });
    add({ epoch: 3, id: "backslash", title: "back\\slash" });
    add({ epoch: 3, id: "backslash-other", title: "backXslash" });
    assert.deepEqual(queryList(db, 3, "issues", parse("issues", "q=_")).items.map(({ id }) => id), ["underscore"]);
    assert.deepEqual(queryList(db, 3, "issues", parse("issues", "q=%5C")).items.map(({ id }) => id), ["backslash"]);
  });

  test("has stable id tie-breaking, returns parsed payload only, and handles empty lists", () => {
    add({ id: "tie-b", number: 9, title: "Tie", atMs: 600, payload: { id: "tie-b", private: "payload only" } });
    add({ id: "tie-a", number: 8, title: "Tie", atMs: 600 });
    const tied = queryList(db, 1, "issues", parse("issues", "q=Tie&sort=title&direction=asc"));
    assert.deepEqual(tied.items.map(({ id }) => id), ["tie-a", "tie-b"]);
    assert.equal(JSON.stringify(tied).includes("tie-b"), true);
    assert.equal(JSON.stringify(tied).includes("private"), true);
    const empty = queryList(db, 9, "issues", parse("issues", "page=5"));
    assert.equal(empty.total, 0);
    assert.equal(empty.matching, 0);
    assert.equal(empty.pages, 0);
    assert.equal(empty.page, 1);
    assert.deepEqual(empty.items, []);
  });
});
