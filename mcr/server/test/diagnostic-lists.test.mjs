import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ListReadModel } from "../list-read-model.mjs";

test("diagnostic lists retain source distinctions and filter before bounded SQLite pages", async t => {
  const db = new DatabaseSync(":memory:"), model = new ListReadModel({ db, checkLayout() {} });
  t.after(() => { model.close(); db.close(); });
  const agent = { tokens: 100, entries_with_usage: 1, entries_without_usage: 1 };
  const source = { revision: 1, sources: ["gitea", "ailog", "retro"].map(id => ({ id, status: "fresh" })),
    objects: { gitea: { issues: [], pulls: [], releases: [], runs: [] }, retro: { lessons: Array.from({ length: 45 }, (_, n) => ({ date: "2026-11-08", source: `Lesson ${n} <script>literal</script>` })) } },
    metrics: {
      "K-60": { value: Object.fromEntries(Array.from({ length: 75 }, (_, n) => [String(n + 1), { agents: { claude: agent }, client_prompts: n, sessions: 1, active_minutes: 2, delegations: 0, review_threads: 0 }])) },
      "K-41": { value: Array.from({ length: 45 }, (_, n) => ({ issue: n + 1, file: `docs/retro/${n + 1}.md`, open_fields: n % 2 })) },
      "K-11": { value: [{ number: 642, title: "A documented decision", state: "decided", implementation: "implemented", provenance: { actor: "relay", kind: "relay", comment: 123 } }] },
      "K-13": { value: [{ number: 760, title: "Release", state: "not_approved", tag: null }] },
      "K-64": { value: [{ issue: 642, title: "Historical only", in_gitea: true, lines: 800, minutes: 180, pull: null }] },
    } };
  await model.offer(source);
  const query = (kind, params = "") => model.query(kind, new URLSearchParams(params));
  assert.equal(query("usage", "state=partial&page=3").items.length, 20);
  assert.equal(query("usage").matching, 75);
  const retros = query("retros", "state=incomplete&page=2&size=5&sort=number&direction=asc");
  assert.equal(retros.matching, 22);
  assert.equal(retros.items[0].number, 12);
  assert.equal(retros.items[0].target.kind, "retro");
  assert.equal(query("lessons", "q=Lesson%2034").matching, 1);
  assert.equal(query("lessons").items[0].at, null, "a recorded calendar day does not establish a time of day or relative event age");
  assert.equal(query("decisions", "state=decided").items[0].target.comment, 123);
  assert.equal(query("decisions", "state=not_approved").matching, 1);
  const effort = query("effort").items[0];
  assert.equal(effort.state, "historical");
  assert.match(effort.description, /not a current PR limit/);
  for (const kind of ["usage", "retros", "lessons", "decisions", "effort"]) {
    const page = query(kind, "size=50");
    assert(page.items.length <= 50);
    assert(Buffer.byteLength(JSON.stringify(page)) < 64 * 1024);
  }
});

test("lesson details follow full source identity across buffered prepend, reorder and removal", async () => {
  const { diagnosticRecords, diagnosticDetails } = await import("../../frontend/scripts/lib/diagnostic-records.js");
  const a = { date: "2026-11-01", source: "Original lesson " + "x".repeat(800) + " first" };
  const b = { ...a, source: a.source.replace(/first$/, "second") };
  const snapshot = (revision, lessons) => ({ revision, objects: { retro: { lessons } } });
  const original = snapshot(1, [a, b]);
  const displayed = [...diagnosticRecords(original, "lessons")];
  const updated = snapshot(2, [{ date: "2026-11-08", source: "Prepended" }, b, a]);
  const current = [...diagnosticRecords(updated, "lessons")];
  assert.notEqual(displayed[0].id, displayed[1].id, "full text beyond an excerpt participates");
  assert.equal(displayed[0].id, current[2].id);
  assert.equal(displayed[1].id, current[1].id);
  assert.deepEqual(diagnosticDetails(updated, "lessons", displayed[0])[2], ["Lesson and references", a.source]);
  const removed = diagnosticDetails(snapshot(3, [b]), "lessons", displayed[0]);
  assert.match(removed[0][1], /no longer.*Update list/);
  assert.doesNotMatch(JSON.stringify(removed), /second/);
  const duplicates = [...diagnosticRecords(snapshot(4, [a, a]), "lessons")];
  assert.equal(new Set(duplicates.map(item => item.id)).size, 2, "identical occurrences are not dropped");
});
