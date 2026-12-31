// Durable, bounded-header history remains independent of the recent log window.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { buildCost } from "../cost.mjs";
import { LOG_HISTORY_SCHEMA } from "../log-history-schema.mjs";
import { LogHistoryStore } from "../log-history-store.mjs";

const AT = "2026-11-06T10:00:00.000Z";
const ID_A = "aaaaaaaaaaaaaaaaaaaaaaaa";
const ID_B = "bbbbbbbbbbbbbbbbbbbbbbbb";
const ID_C = "cccccccccccccccccccccccc";

function setup() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(LOG_HISTORY_SCHEMA);
  const store = new LogHistoryStore({ db, clock: () => new Date(AT) });
  return { db, store };
}

function metadata({
  id = ID_A,
  time = AT,
  sender = "claude-code",
  recipient = "adam",
  model = "claude-test",
  kind = "answer",
  issue = 781,
  session = "session-1",
  thread = null,
  pr = null,
  head_sha = null,
  role = null,
  tokens = null,
  supersedes = null,
  extra = {},
} = {}) {
  return {
    kind: "event",
    legacy: false,
    supersedes,
    event: {
      id, time, sender, recipient, model, event: kind, issue, session,
      thread, pr, head_sha, role, tokens, ...extra,
    },
  };
}

function record(name, parsed, fingerprint = name) {
  return { name, fingerprint, parsed };
}

function start(store, manifest = "manifest-1", total = 1) {
  store.begin(manifest, total);
}

describe("LogHistoryStore", () => {
  test("local source subtotals use the receipt marker and preserve mixed and deduplicated usage", () => {
    const { db, store } = setup();
    const gpu = metadata({ sender: "ollama", recipient: "local-queue", role: "gpu-development", model: "qwen:7b", tokens: { input: 20, cached_input: 8, output: 3 } });
    const historical = metadata({ id: ID_B, session: "historical", sender: "ollama", role: "ai-crew", model: "qwen:7b", tokens: { output: 7 } });
    const unspecified = metadata({ id: ID_C, session: "ambiguous-local", sender: "ollama", model: "qwen:7b", tokens: { output: 4 } });
    const review = metadata({ id: "dddddddddddddddddddddddd", session: "review", sender: "ollama", recipient: "local-queue", role: "gpu-review-slice", tokens: { input: 5, output: 2 } });
    start(store, "local", 5);
    store.applyBatch([record("gpu.md", gpu), record("gpu-alias.md", gpu), record("ollama.md", historical), record("harness.md", unspecified), record("review.md", review)], { cursor: 5 });
    store.finish();
    const rows = store.costRows();
    const cost = buildCost({ days: [AT.slice(0, 10)], logRows: rows, sourceRows: [], codexFromSources: false });
    assert.deepEqual(cost.log[0].local_sources, { gpu: 22, ollama: 7 });
    assert.equal(cost.issues.rows[0].agents.ollama, 33);
    assert.equal(store.dailyRows().find(row => row.agent === "ollama").counted, 33);
    db.close();
  });

  test("counts an alias once and ignores an exact duplicate on reprocessing", () => {
    const { db, store } = setup();
    start(store, "m1", 2);
    const parsed = metadata();
    store.applyBatch([record("first.md", parsed, "f1"), record("alias.md", parsed, "f2")], { cursor: 2 });
    store.finish();

    const report = store.report();
    assert.equal(report.events, 1);
    assert.equal(report.recorded_files, 2);
    assert.equal(report.skip_reasons.duplicate_metadata, 1);
    const generation = report.generation;
    const restarted = new LogHistoryStore({ db, clock: () => new Date(AT) });
    restarted.begin("m1", 2);
    restarted.applyBatch([record("first.md", parsed, "f1"), record("alias.md", parsed, "f2")], { cursor: 2 });
    restarted.finish();
    assert.equal(restarted.report().generation, generation);
    assert.equal(restarted.report().events, 1);
    db.close();
  });

  test("resolves cross-batch supersedes references by filename and event ID", () => {
    for (const [target, supersedes] of [["old.md", "old.md"], ["old.md", ID_A]]) {
      const { db, store } = setup();
      start(store, `m-${supersedes}`, 2);
      store.applyBatch([record("old.md", metadata({ id: ID_A, tokens: { total: 10 } }), "old-fingerprint")], { cursor: 1 });
      store.applyBatch([record("new.md", metadata({ id: ID_B, tokens: { total: 20 }, supersedes }), "new-fingerprint")], { cursor: 2 });
      store.finish();
      assert.equal(store.report().events, 1, `target ${target} should be inactive`);
      assert.equal(store.usage().by_issue["781"].agents.claude.tokens, 20);
      db.close();
    }
  });

  test("a corrected file name retracts the old event contribution", () => {
    const { db, store } = setup();
    start(store, "correction", 1);
    store.applyBatch([record("same.md", metadata({ id: ID_A, tokens: { total: 10 } }), "fingerprint-1")]);
    store.applyBatch([record("same.md", metadata({ id: ID_B, tokens: { total: 25 } }), "fingerprint-2")]);
    store.finish();
    assert.equal(store.report().events, 1);
    assert.equal(store.usage().by_issue["781"].agents.claude.tokens, 25);
    db.close();
  });

  test("a later source window never erases historical events", () => {
    const { db, store } = setup();
    start(store, "window-1", 1);
    store.applyBatch([record("older.md", metadata({ id: ID_A, tokens: { total: 10 } }))]);
    store.finish();
    store.begin("window-2", 1);
    store.applyBatch([record("newer.md", metadata({ id: ID_B, time: "2026-11-07T10:00:00.000Z", tokens: { total: 20 } }))]);
    store.finish();
    assert.equal(store.report().events, 2);
    assert.equal(store.usage().by_issue["781"].agents.claude.tokens, 30);
    db.close();
  });

  test("stores daily Codex uncached usage and distinguishes answers without usage", () => {
    const { db, store } = setup();
    start(store, "usage", 2);
    store.applyBatch([
      record("codex.md", metadata({ id: ID_A, sender: "codex", model: "gpt-test", tokens: { input: 100, cached_input: 70, output: 20, cache_creation: 5, cache_read: 999 } })),
      record("missing.md", metadata({ id: ID_B, sender: "codex", model: "gpt-test", tokens: null })),
    ]);
    store.finish();
    const row = store.dailyRows().find((item) => item.agent === "codex");
    assert.equal(row.measured, 1);
    assert.equal(row.missing, 1);
    assert.equal(row.counted, 55);
    assert.equal(row.cached_input, 70);
    assert.equal(row.cache_read, 999);
    const agent = store.usage().by_issue["781"].agents.codex;
    assert.equal(agent.tokens, 55);
    assert.equal(agent.entries_with_usage, 1);
    assert.equal(agent.entries_without_usage, 1);
    db.close();
  });

  test("normalizes legacy events and reports skip reasons", () => {
    const { db, store } = setup();
    start(store, "legacy", 3);
    const legacy = metadata({ id: ID_A });
    legacy.legacy = true;
    store.applyBatch([
      record("legacy.md", legacy),
      record("old-format.md", { kind: "skip", reason: "unsupported_legacy", legacy: true }),
      record("broken.md", { kind: "skip", reason: "malformed_header", legacy: false }),
    ]);
    store.finish();
    const report = store.report();
    assert.equal(report.events, 1);
    assert.equal(report.legacy_normalized, 1);
    assert.equal(report.skipped_files, 2);
    assert.equal(report.skip_reasons.unsupported_legacy, 1);
    assert.equal(report.skip_reasons.malformed_header, 1);
    db.close();
  });

  test("period deltas use event time and exclude old backfill and superseded contributions", () => {
    const { db, store } = setup();
    start(store, "period", 5);
    store.applyBatch([
      record("old.md", metadata({ id: ID_A, time: "2026-10-24T10:00:00Z", tokens: { total: 9000 } })),
      record("current.md", metadata({ id: ID_B, tokens: { total: 30 } })),
      record("prompt.md", metadata({ id: ID_C, sender: "adam", recipient: "codex", kind: "prompt", tokens: null })),
      record("missing.md", metadata({ id: "dddddddddddddddddddddddd", sender: "codex", model: "gpt-test" })),
    ]);
    store.finish();
    const since = "2026-11-06T09:00:00Z";
    const until = new Date("2026-11-06T11:00:00Z");
    assert.deepEqual(store.usageBetween(since, until), {
      prompts: 1, log_events: 3, tokens: { claude: 30, codex: null, ollama: 0 }, missing_usage: { codex: 1 },
    });
    store.applyBatch([record("correction.md", metadata({ id: "eeeeeeeeeeeeeeeeeeeeeeee", tokens: { total: 40 }, supersedes: ID_B }))]);
    assert.equal(store.usageBetween(since, until).tokens.claude, 40);
    assert.equal(store.usageBetween(since, until).log_events, 3);
    assert.equal(store.usageBetween(AT, until).log_events, 0, "lower boundary is exclusive");
    assert.equal(store.usageBetween("invalid", until), null);
    assert.equal(store.usageBetween("2026-11-07T00:00:00Z", until), null);
    db.close();
  });

  test("retains per-issue, session, and PR-attributed usage across rotation", () => {
    const { db, store } = setup();
    start(store, "pre-rotation", 1);
    store.applyBatch([record("review.md", metadata({ id: ID_A, issue: null, pr: 81, sender: "codex", model: "gpt-test", event: undefined, kind: "review", role: "review-pr", thread: "thread-1", session: "session-review", tokens: { total: 40 } }))]);
    store.finish();
    store.begin("post-rotation", 1);
    store.applyBatch([record("new.md", metadata({ id: ID_B, issue: 999, session: "session-new", tokens: { total: 15 } }))]);
    store.finish();
    const value = store.usage([{ number: 81, closes: [46], refs: [], head_ref: "feature/46-example" }]);
    assert.equal(value.by_issue["46"].agents.codex.tokens, 40);
    assert.equal(value.by_issue["46"].sessions, 1);
    assert.equal(value.by_issue["46"].review_threads, 1);
    assert.equal(value.by_issue["999"].agents.claude.tokens, 15);
    db.close();
  });

  test("drops arbitrary body fields and sanitizes secret-looking metadata before persistence", () => {
    const { db, store } = setup();
    start(store, "secret-check", 1);
    store.applyBatch([record("safe.md", metadata({
      model: `ghp_${"a".repeat(24)}`,
      session: "password=hunter2",
      extra: { answer: "private answer body", body: "private prompt body", password: "plain-secret", api_key: "key-secret" },
    }))]);
    store.finish();
    const rows = db.prepare("SELECT * FROM log_history_events").all();
    const persisted = JSON.stringify(rows);
    for (const secret of ["hunter2", "private answer body", "private prompt body", "plain-secret", "key-secret", `ghp_${"a".repeat(24)}`]) {
      assert.equal(persisted.includes(secret), false, `${secret} must not persist`);
    }
    assert.equal(rows[0].model, null, "redacted model metadata is omitted");
    assert.equal(rows[0].session, null, "redacted opaque metadata is omitted");
    db.close();
  });
});

test("a Codex subagent reply is counted once for Codex on ingest and after repairing prior attribution", () => {
  const { db, store } = setup();
  start(store);
  const event = metadata({ sender: "subagent-editor", recipient: "codex", model: "gpt-x", kind: "subagent-answer", tokens: { input: 7, output: 4 } });
  store.applyBatch([record("draft.md", event)], { complete: true });
  const actor = () => db.prepare("SELECT agent FROM log_history_events").get().agent;
  const totals = () => db.prepare("SELECT agent,counted FROM log_history_rollups").all().map(row => [row.agent, row.counted]);
  assert.equal(actor(), "codex");
  assert.deepEqual(totals(), [["codex", 11]]);
  db.exec("UPDATE log_history_events SET agent='claude'; UPDATE log_history_rollups SET agent='claude'");
  store.reconcileSubagentActors();
  assert.equal(actor(), "codex");
  assert.deepEqual(totals(), [["codex", 11]]);
  const generation = store.state().generation;
  store.reconcileSubagentActors();
  assert.equal(store.state().generation, generation);
  assert.equal(store.usage().totals.agents.codex.tokens, 11);
  db.close();
});
