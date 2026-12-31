// Historical log import reads bounded headers into the durable archive, never message bodies.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rename, rm, symlink, link, copyFile, utimes } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LOG_HISTORY_SCHEMA } from "../log-history-schema.mjs";
import { LogHistoryStore } from "../log-history-store.mjs";
import { backfillLogHistory, ingestLiveLogMetadata } from "../log-history-import.mjs";
import { readAiLog } from "../adapters/ailog.mjs";

const BODY_CANARY = "BODY-CANARY-IMPORT-781-9f31";

function makeStore() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(LOG_HISTORY_SCHEMA);
  return { db, history: new LogHistoryStore({ db }) };
}

async function source() {
  const root = await mkdtemp(join(tmpdir(), "mcr-log-history-"));
  const dir = join(root, "ai-log");
  await mkdir(dir);
  return { root, dir };
}

async function cleanup(root, db) {
  db?.close();
  await rm(root, { recursive: true, force: true });
}

function legacyHeader(date, sender = "adam", recipient = "codex") {
  const stamp = `${date.slice(0, 10)} ${date.slice(11, 19)} CEST`;
  return `# ${stamp} · ${sender} → ${recipient}\n\n`;
}

function structured({ date = "2026-11-06 10:00:00 CEST", sender = "claude-code", recipient = "adam", model = "claude-test", event = "answer", issue = 781, session = "session-1", tokens = "total: 10", supersedes = null, body = "safe body" } = {}) {
  const replacement = supersedes ? `\nsupersedes_hook_entry: ${supersedes}` : "";
  return [
    `# ${date} · ${sender} (${model}) → ${recipient}`,
    "",
    "```yaml",
    `event: ${event}`,
    `issue: ${issue}`,
    `session: ${session}`,
    "tokens:",
    `  ${tokens}${replacement}`,
    "```",
    "",
    body,
    "",
  ].join("\n");
}

describe("log history import", () => {
  test("backfills more than 5000 files and restores the earliest date", async () => {
    const { root, dir } = await source();
    const { db, history } = makeStore();
    try {
      const count = 5001;
      await writeFile(join(dir, "00000-oldest.md"), legacyHeader("2020-06-30 23:00:00"), "utf8");
      for (let index = 0; index < count - 1; index++) {
        const date = new Date(Date.UTC(2020, 6, 1, 0, 0, index)).toISOString().replace("T", " ").slice(0, 19);
        const name = `event-${String(index).padStart(5, "0")}.md`;
        await writeFile(join(dir, name), legacyHeader(date), "utf8");
      }
      const report = await backfillLogHistory({ root, history });
      assert.equal(report.complete, true);
      assert.equal(report.source_files, count);
      assert.equal(report.processed_files, count);
      assert.equal(report.events, count);
      assert.equal(report.first_day, "2020-06-30");
      assert.ok(report.last_day > report.first_day, "archive spans beyond its earliest date");
    } finally {
      await cleanup(root, db);
    }
  });

  test("a completed import is idempotent and returns without rescanning source files", async () => {
    const { root, dir } = await source();
    const { db, history } = makeStore();
    try {
      await writeFile(join(dir, "one.md"), legacyHeader("2026-11-06 10:00:00"), "utf8");
      const first = await backfillLogHistory({ root, history });
      await rename(dir, `${dir}.unavailable`);
      const restarted = new LogHistoryStore({ db });
      const second = await backfillLogHistory({ root, history: restarted });
      assert.equal(second.events, first.events);
      assert.equal(second.generation, first.generation);
      assert.equal(second.complete, true);
    } finally {
      await cleanup(root, db);
    }
  });

  test("aborts at a committed 100-file chunk and resumes from its saved cursor", async () => {
    const { root, dir } = await source();
    const { db, history } = makeStore();
    try {
      const count = 205;
      for (let index = 0; index < count; index++) {
        const date = new Date(Date.UTC(2026, 0, 1, 0, index)).toISOString().replace("T", " ").slice(0, 19);
        await writeFile(join(dir, `event-${String(index).padStart(3, "0")}.md`), legacyHeader(date), "utf8");
      }
      const controller = new AbortController();
      const firstChunks = [];
      const first = await backfillLogHistory({ root, history, signal: controller.signal, onChunk: (report) => {
        firstChunks.push(report.processed_files);
        controller.abort();
      } });
      assert.deepEqual(firstChunks, [100]);
      assert.equal(first.interrupted, true);
      assert.equal(first.processed_files, 100);
      assert.equal(first.events, 100);
      assert.equal(first.complete, false);

      const restarted = new LogHistoryStore({ db });
      const resumedChunks = [];
      const resumed = await backfillLogHistory({ root, history: restarted, onChunk: (report) => resumedChunks.push(report.processed_files) });
      assert.deepEqual(resumedChunks, [200, 205]);
      assert.equal(resumed.complete, true);
      assert.equal(resumed.processed_files, count);
      assert.equal(resumed.events, count);
      assert.equal(resumed.skip_reasons.duplicate_metadata ?? 0, 0);
    } finally {
      await cleanup(root, db);
    }
  });

  test("live ingestion ignores body-only changes and imports changed headers with supersedes", async () => {
    const { root, dir } = await source();
    const { db, history } = makeStore();
    try {
      const oldPath = join(dir, "old.md");
      await writeFile(oldPath, structured({ tokens: "total: 10", body: BODY_CANARY }), "utf8");
      const first = await readAiLog({ root });
      await ingestLiveLogMetadata(history, first.events, { root });
      assert.equal(history.report().events, 1);
      assert.equal(history.usage().by_issue["781"].agents.claude.tokens, 10);
      const fingerprint = db.prepare("SELECT fingerprint FROM log_history_files WHERE name='old.md'").get().fingerprint;

      await writeFile(oldPath, structured({ tokens: "total: 10", body: `${BODY_CANARY} with changed body bytes` }), "utf8");
      const bodyChanged = await readAiLog({ root });
      await ingestLiveLogMetadata(history, bodyChanged.events, { root });
      assert.equal(db.prepare("SELECT fingerprint FROM log_history_files WHERE name='old.md'").get().fingerprint, fingerprint);
      assert.equal(history.report().events, 1);
      assert.equal(history.usage().by_issue["781"].agents.claude.tokens, 10);

      await writeFile(join(dir, "wrapper.md"), structured({ tokens: "total: 25", supersedes: "old.md", body: "wrapper body" }), "utf8");
      const changed = await readAiLog({ root });
      await ingestLiveLogMetadata(history, changed.events, { root });
      assert.equal(history.report().events, 1);
      assert.equal(history.usage().by_issue["781"].agents.claude.tokens, 25);
      assert.equal(db.prepare("SELECT supersedes FROM log_history_events WHERE active=1").get().supersedes, "old.md");
    } finally {
      await cleanup(root, db);
    }
  });

  test("reports unknown timestamps, legacy normalization, and duplicate metadata", async () => {
    const { root, dir } = await source();
    const { db, history } = makeStore();
    try {
      const valid = legacyHeader("2026-11-06 10:00:00");
      await writeFile(join(dir, "one.md"), valid, "utf8");
      await writeFile(join(dir, "alias.md"), valid, "utf8");
      await writeFile(join(dir, "unknown-time.md"), "# 2026-11-06 10:01:00 · adam → codex\n\nlegacy text\n", "utf8");
      const report = await backfillLogHistory({ root, history });
      assert.equal(report.events, 1);
      assert.equal(report.legacy_normalized, 2);
      assert.equal(report.skip_reasons.duplicate_metadata, 1);
      assert.equal(report.skip_reasons.invalid_time, 1);
      assert.equal(report.skipped_files, 2, "duplicate aliases and invalid timestamps are both accounted for");
    } finally {
      await cleanup(root, db);
    }
  });

  test("skips symlinks, hardlinks, oversized headers, and malformed headers", async () => {
    const { root, dir } = await source();
    const { db, history } = makeStore();
    try {
      const target = join(dir, "target.md");
      await writeFile(target, legacyHeader("2026-11-06 10:00:00"), "utf8");
      await symlink(target, join(dir, "symlink.md"));
      await link(target, join(dir, "hardlink.md"));
      await writeFile(join(dir, "oversized.md"), [
        "# 2026-11-06 10:01:00 CEST · adam → codex",
        "",
        "```yaml",
        "event: prompt",
        "x".repeat(8300),
        "```",
        "",
      ].join("\n"), "utf8");
      await writeFile(join(dir, "malformed.md"), "plain text without a header\n", "utf8");
      const report = await backfillLogHistory({ root, history });
      assert.equal(report.skip_reasons.not_regular, 2, "both names of the hardlinked file; a symbolic link is no entry at all");
      assert.equal(report.skip_reasons.oversized_header, 1);
      assert.equal(report.skip_reasons.malformed_header, 1);
      assert.equal(report.events, 0);
    } finally {
      await cleanup(root, db);
    }
  });

  test("serialized database bytes never contain a message-body canary", async () => {
    const { root, dir } = await source();
    const { db, history } = makeStore();
    try {
      await writeFile(join(dir, "body.md"), `${legacyHeader("2026-11-06 10:00:00")}${BODY_CANARY}\n`, "utf8");
      await backfillLogHistory({ root, history });
      const serialized = db.serialize();
      assert.equal(serialized.includes(Buffer.from(BODY_CANARY)), false);
      assert.equal((await readFile(join(dir, "body.md"), "utf8")).includes(BODY_CANARY), true, "canary exists only in synthetic source fixture");
    } finally {
      await cleanup(root, db);
    }
  });
});


describe("observed log rename provenance (#812)", () => {
  const content = total => structured({ tokens: "total: " + total });
  const tokens = history => history.usage().by_issue["781"].agents.claude.tokens;
  async function correct(path, total) {
    await writeFile(path, content(total));
    await utimes(path, new Date("2026-11-08T00:00:00Z"), new Date("2026-11-08T" + (total === 25 ? "01" : "02") + ":00:00Z"));
  }
  test("a real rename followed by correction retracts its old contribution across store restart", async () => {
    const { root, dir } = await source(), { db, history } = makeStore();
    try {
      await writeFile(join(dir, "old.md"), content(10));
      await backfillLogHistory({ root, history });
      const pendingWindow = await readAiLog({ root });
      await rename(join(dir, "old.md"), join(dir, "renamed.md"));
      await backfillLogHistory({ root, history, rescan: true });
      const restarted = new LogHistoryStore({ db });
      await correct(join(dir, "renamed.md"), 25);
      await backfillLogHistory({ root, history: restarted, rescan: true });
      assert.equal(restarted.report().events, 1);
      assert.equal(tokens(restarted), 25);
      await ingestLiveLogMetadata(restarted, pendingWindow.events, { root });
      assert.equal(tokens(restarted), 25, "a late missing-name read cannot reactivate the retired alias");
      assert.equal(restarted.report().skip_reasons.renamed_metadata, 1);
      assert.equal(restarted.report().retained_files, 0);
      const generation = restarted.report().generation;
      await backfillLogHistory({ root, history: restarted, rescan: true });
      assert.equal(restarted.report().generation, generation, "completed reconciliation is idempotent");
    } finally { await cleanup(root, db); }
  });
  test("a copied duplicate and rotated original are not guessed to be a rename", async () => {
    const { root, dir } = await source(), { db, history } = makeStore();
    try {
      await writeFile(join(dir, "old.md"), content(10));
      await backfillLogHistory({ root, history });
      await copyFile(join(dir, "old.md"), join(dir, "copy.md"));
      await rm(join(dir, "old.md"));
      await backfillLogHistory({ root, history, rescan: true });
      await correct(join(dir, "copy.md"), 25);
      await backfillLogHistory({ root, history, rescan: true });
      assert.equal(history.report().events, 2);
      assert.equal(tokens(history), 35, "rotated evidence survives without physical rename proof");
      assert.equal(history.report().skip_reasons.renamed_metadata, undefined);
    } finally { await cleanup(root, db); }
  });
  test("rename chains and a rename back to a former filename preserve one logical contribution", async () => {
    const { root, dir } = await source(), { db, history } = makeStore();
    try {
      await writeFile(join(dir, "a.md"), content(10));
      await backfillLogHistory({ root, history });
      for (const [from, to] of [["a.md", "b.md"], ["b.md", "c.md"]]) {
        await rename(join(dir, from), join(dir, to));
        await backfillLogHistory({ root, history, rescan: true });
      }
      await correct(join(dir, "c.md"), 25);
      await backfillLogHistory({ root, history, rescan: true });
      assert.equal(tokens(history), 25);
      await rename(join(dir, "c.md"), join(dir, "a.md"));
      await backfillLogHistory({ root, history, rescan: true });
      await correct(join(dir, "a.md"), 30);
      await backfillLogHistory({ root, history, rescan: true });
      assert.equal(history.report().events, 1);
      assert.equal(tokens(history), 30);
    } finally { await cleanup(root, db); }
  });
  test("a retired filename reused after target rotation preserves both events across SQLite reopen", async () => {
    const { root, dir } = await source();
    const path = join(root, "history.db");
    let db = new DatabaseSync(path);
    db.exec(LOG_HISTORY_SCHEMA);
    let history = new LogHistoryStore({ db });
    try {
      await writeFile(join(dir, "a.md"), content(10));
      await backfillLogHistory({ root, history });
      await rename(join(dir, "a.md"), join(dir, "b.md"));
      await backfillLogHistory({ root, history, rescan: true });
      db.close(); db = new DatabaseSync(path); history = new LogHistoryStore({ db });
      await rm(join(dir, "b.md"));
      await correct(join(dir, "a.md"), 25);
      await backfillLogHistory({ root, history, rescan: true });
      assert.equal(tokens(history), 35, "reuse is unrelated content; the rotated event must remain active");
      assert.equal(history.report().events, 2);
      db.close(); db = new DatabaseSync(path); history = new LogHistoryStore({ db });
      await backfillLogHistory({ root, history, rescan: true });
      assert.equal(tokens(history), 35, "restart and repeat reconciliation preserve both contributions");
    } finally { await cleanup(root, db); }
  });
  test("store rejects stale retired-destination fingerprint as rename proof transactionally", async () => {
    const { root, dir } = await source(), { db, history } = makeStore();
    try {
      await writeFile(join(dir, "a.md"), content(10));
      await backfillLogHistory({ root, history });
      await rename(join(dir, "a.md"), join(dir, "b.md"));
      await backfillLogHistory({ root, history, rescan: true });
      const old = history.fileRecord("b.md");
      const { readHistoryMetadata } = await import("../log-history-metadata.mjs");
      const parsed = readHistoryMetadata(content(25), true, "ai-log/a.md");
      assert.throws(() => history.applyBatch([{ name: "a.md", fingerprint: "f".repeat(64), parsed, renamedFrom: old }]), /Unverified historical rename/);
      assert.equal(tokens(history), 10);
      assert.equal(history.report().events, 1);
    } finally { await cleanup(root, db); }
  });
  test("an explicit supersede by a former filename follows the observed rename after correction", async () => {
    const { root, dir } = await source(), { db, history } = makeStore();
    try {
      await writeFile(join(dir, "old.md"), content(10));
      await backfillLogHistory({ root, history });
      await rename(join(dir, "old.md"), join(dir, "renamed.md"));
      await backfillLogHistory({ root, history, rescan: true });
      await writeFile(join(dir, "superseding.md"), structured({ date: "2026-11-06 11:00:00 CEST", tokens: "total: 30", supersedes: "old.md" }));
      await backfillLogHistory({ root, history, rescan: true });
      await correct(join(dir, "renamed.md"), 25);
      await backfillLogHistory({ root, history, rescan: true });
      assert.equal(history.report().events, 1);
      assert.equal(tokens(history), 30);
    } finally { await cleanup(root, db); }
  });
});

describe("Links and interrupted moves (issue 2704)", () => {
  test("a linked entry is not adopted in either layout; a second name that goes away is read again", async () => {
    const { root, dir } = await source();
    const { db, history } = makeStore();
    try {
      const canary = join(root, "canary.md");
      await writeFile(canary, "# 2026-11-06 10:00:00 CEST · adam → codex\n\n```yaml\nevent: prompt\nsession: canary\n```\n", "utf8");
      const day = join(dir, "2026", "11", "06");
      await mkdir(day, { recursive: true });
      await symlink(canary, join(day, "20261106-100000-adam-codex.md"));
      await symlink(canary, join(dir, "20261106-110000-adam-codex.md"));
      const name = "20261106-120000-adam-codex.md";
      await writeFile(join(dir, name), "# 2026-11-06 12:00:00 CEST · adam → codex\n\n```yaml\nevent: prompt\nsession: s-1\n```\n", "utf8");
      await link(join(dir, name), join(day, name));
      let report = await backfillLogHistory({ root, history });
      assert.equal(report.events, 0);
      assert.equal(report.skip_reasons.not_regular, 1);
      await rm(join(dir, name));
      report = await backfillLogHistory({ root, history, rescan: true });
      assert.equal(report.events, 1);
      assert.equal(report.skip_reasons.not_regular ?? 0, 0);
    } finally {
      await cleanup(root, db);
    }
  });
});
