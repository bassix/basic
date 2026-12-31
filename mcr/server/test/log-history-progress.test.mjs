import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LOG_HISTORY_SCHEMA } from "../log-history-schema.mjs";
import { LogHistoryStore } from "../log-history-store.mjs";
import { backfillLogHistory } from "../log-history-import.mjs";

async function setup(t) {
  const root = await mkdtemp(join(tmpdir(), "mcr-progress-"));
  await mkdir(join(root, "ai-log"));
  const db = new DatabaseSync(":memory:"); db.exec(LOG_HISTORY_SCHEMA);
  const history = new LogHistoryStore({ db });
  t.after(async () => { db.close(); await rm(root, { recursive: true, force: true }); });
  for (let n = 0; n < 205; n++) await writeFile(join(root, "ai-log", `${String(n).padStart(3, "0")}.md`), `# 2026-11-01 10:${String(Math.floor(n / 60)).padStart(2, "0")}:${String(n % 60).padStart(2, "0")} CET · codex → adam\n\nSynthetic metadata fixture.\n`);
  let reports = 0;
  const report = history.report.bind(history);
  history.report = () => { reports++; return report(); };
  return { root, history, reports: () => reports };
}

test("unobserved import and unchanged reconciliation calculate only their final full report", async t => {
  const { root, history, reports } = await setup(t);
  const first = await backfillLogHistory({ root, history });
  assert.equal(first.events, 205);
  assert.equal(first.processed_files, 205);
  assert.equal(reports(), 1, "no unused full quality report for each committed chunk");
  const repeated = await backfillLogHistory({ root, history, rescan: true });
  assert.equal(reports(), 2, "unchanged reconciliation still needs only its final report");
  assert.equal(repeated.events, 205);
  assert.equal(repeated.generation, first.generation);
  assert.deepEqual(repeated.skip_reasons, first.skip_reasons);
});

test("explicit progress remains awaited after each committed chunk and rejection resumes safely", async t => {
  const { root, history, reports } = await setup(t), cursors = [];
  await assert.rejects(backfillLogHistory({ root, history, onChunk: async report => {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(history.state().cursor, report.processed_files);
    cursors.push(report.processed_files);
    throw new Error("Synthetic observer failure");
  } }), /Synthetic observer failure/);
  assert.equal(history.state().cursor, 100);
  assert.equal(history.state().complete, 0);
  const resumed = await backfillLogHistory({ root, history, onChunk: async report => {
    await new Promise(resolve => setImmediate(resolve));
    assert.equal(history.state().cursor, report.processed_files);
    cursors.push(report.processed_files);
  } });
  assert.deepEqual(cursors, [100, 200, 205]);
  assert.equal(reports(), 4, "one explicit report per observed chunk, plus final return");
  assert.equal(resumed.events, 205);
  assert.equal(resumed.processed_files, 205);
  assert.equal(resumed.complete, true);
});

test("cursor-only progress reuses full quality scans while data changes invalidate them", async t => {
  const { root, history } = await setup(t);
  await backfillLogHistory({ root, history });
  let qualityScans = 0;
  const prepare = history.db.prepare.bind(history.db);
  history.db.prepare = sql => { if (sql.includes("WITH ranked")) qualityScans++; return prepare(sql); };
  // A reopened in-memory projection has a cold cache but the same durable state.
  const reader = new LogHistoryStore({ db: history.db });
  const first = reader.report();
  assert.equal(qualityScans, 1);
  for (const cursor of [0, 100, 200, 205]) {
    history.write(() => history.db.prepare("UPDATE log_history_state SET cursor=? WHERE id=1").run(cursor));
    const report = reader.report();
    assert.equal(report.processed_files, cursor);
    assert.equal(report.source_files, 205);
    assert.equal(report.events, first.events);
    assert.equal(report.skipped_files, first.skipped_files);
  }
  assert.equal(qualityScans, 1, "changing the checkpoint cursor is not a quality-data change");
  history.applyBatch([{ name: "missing-time.md", fingerprint: "skip", parsed: { kind: "skip", reason: "invalid_time", legacy: false } }]);
  const changed = reader.report();
  assert.equal(qualityScans, 2, "a new skip disposition invalidates the quality cache");
  assert.equal(changed.skipped_files, 1);
  assert.equal(changed.skip_reasons.invalid_time, 1);
  assert.equal(changed.events, first.events);
  history.write(() => history.db.prepare("UPDATE log_history_state SET complete=0,cursor=2,total=206 WHERE id=1").run());
  const partial = reader.report();
  assert.equal(partial.complete, false);
  assert.equal(partial.source_files, 206);
  assert.match(partial.note, /2 of 206/);
  history.write(() => history.db.prepare("UPDATE log_history_state SET cursor=3 WHERE id=1").run());
  assert.match(reader.report().note, /3 of 206/);
  assert.equal(qualityScans, 3, "incomplete progress is current without repeated quality scans");
});

test("bounded issue options reuse their data generation and reflect a newly imported issue", async t => {
  const { root, history } = await setup(t);
  await backfillLogHistory({ root, history });
  let optionQueries = 0;
  const prepare = history.db.prepare.bind(history.db);
  history.db.prepare = sql => { if (sql.startsWith("SELECT DISTINCT issue")) optionQueries++; return prepare(sql); };
  const initial = history.page(new URLSearchParams());
  assert.equal(initial.matching, 205);
  assert.deepEqual(initial.issues, ["none"]);
  history.page(new URLSearchParams("page=2&agent=codex"));
  assert.equal(optionQueries, 1);
  history.applyBatch([{ name: "new-issue.md", fingerprint: "new", parsed: { kind: "event", legacy: false, event: {
    id: "a".repeat(24), time: "2026-11-02T10:00:00Z", sender: "codex", recipient: "adam", event: "answer", issue: 999, tokens: { total: 1 },
  } } }]);
  const changed = history.page(new URLSearchParams());
  assert.equal(optionQueries, 2);
  assert.equal(changed.matching, 206);
  assert.deepEqual(changed.issues, [999, "none"]);
  assert.equal(history.page(new URLSearchParams("issue=999")).matching, 1);
});
