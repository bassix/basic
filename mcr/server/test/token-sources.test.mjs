// Token usage at its source (#948): cumulative-to-delta, day boundaries, garbage lines, no content stored.
import { describe, test } from "node:test";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
import { appendFileSync, mkdirSync, mkdtempSync, readdirSync, renameSync, rmSync, statSync, symlinkSync, truncateSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { AGY_ROW_BATCH_SIZE, agyCoveredDays, agyFileKey, agyGenerationKeys, agyRowCoversDay, decodeAgyTimestamp, decodeProtobuf, issueOfWorkTree, MAX_AGY_BLOB_BYTES, MAX_AGY_COPY_BYTES, parseAgyGeneration, parseAgyRecord, parseClaudeChunk, parseCodexChunk, readChunk, readNew, TokenSourceImporter, TokenSourceStore, workTree } from "../token-sources.mjs";
import { historyDailySeries } from "../log-history-series.mjs";
import { buildCost } from "../cost.mjs";
import { LOG_HISTORY_SCHEMA } from "../log-history-schema.mjs";
import { LogHistoryStore } from "../log-history-store.mjs";
import { LogHistory } from "../log-history.mjs";
import { createLogRoutes, logPage } from "../routes/log.mjs";
import { createStoragePolicy } from "../storage-secrets.mjs";

const ROOT = "/host/basic";
const SECRET = "SECRET-PROMPT-TEXT";
const line = (value) => `${JSON.stringify(value)}\n`;
const meta = (cwd, id = "s1") => line({ type: "session_meta", payload: { id, cwd, instructions: SECRET } });
const turn = (model) => line({ type: "turn_context", payload: { model } });
const usage = (input, cached, output, reasoning = 0) => ({ input_tokens: input, cached_input_tokens: cached, cache_write_input_tokens: 0, output_tokens: output, reasoning_output_tokens: reasoning });
const count = (timestamp, total, last = total) => line({ timestamp, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: usage(...total), last_token_usage: usage(...last) } } });

describe("workTree", () => {
  test("separates main checkout, worktrees and foreign projects", () => {
    assert.equal(workTree(ROOT, ROOT), "");
    assert.equal(workTree(`${ROOT}/mcr`, ROOT), "");
    assert.equal(workTree(`${ROOT}/.cache/worktrees/948/mcr`, ROOT), "948");
    assert.equal(workTree("/host/basic-other", ROOT), null);
    assert.equal(workTree(undefined, ROOT), null);
  });
});

describe("issueOfWorkTree", () => {
  test("takes the leading issue number", () => {
    assert.equal(issueOfWorkTree("948"), 948);
    assert.equal(issueOfWorkTree("948b"), 948);
    assert.equal(issueOfWorkTree("948-mcr"), 948);
    assert.equal(issueOfWorkTree("mcr-runtime"), null);
    assert.equal(issueOfWorkTree(""), null);
  });
});

describe("Codex rollout parsing", () => {
  test("keeps only the worktree name in the context, never the raw cwd, and migrates an old context", () => {
    const first = parseCodexChunk(meta(`${ROOT}/.cache/worktrees/948/mcr`) + turn("m"), {}, ROOT);
    assert.equal(first.ctx.tree, "948");
    assert.ok(!JSON.stringify(first.ctx).includes("/.cache/"));
    const old = parseCodexChunk(count("2026-11-09T10:00:00Z", [5, 0, 5]), { session: "s", cwd: `${ROOT}/.cache/worktrees/12`, model: "m" }, ROOT);
    assert.equal(old.rows[0].worktree, "12");
    assert.equal(old.ctx.cwd, undefined);
  });

  test("attributes cumulative totals as deltas per Berlin day and model", () => {
    const text = meta(`${ROOT}/.cache/worktrees/948`) + turn("gpt-x")
      + count("2026-11-09T10:00:00Z", [100, 40, 10])
      + count("2026-11-09T10:00:01Z", [100, 40, 10]) // repeated event
      + count("2026-11-09T22:30:00Z", [300, 140, 30]) // 23:30 Berlin, still the 9th
      + count("2026-11-09T23:30:00Z", [400, 150, 50]); // 00:30 Berlin on the 10th
    const { rows } = parseCodexChunk(text, {}, ROOT);
    const by = Object.fromEntries(rows.map((r) => [r.day, r]));
    assert.equal(rows.length, 2);
    assert.deepEqual([by["2026-11-09"].input, by["2026-11-09"].cache_read, by["2026-11-09"].output], [300, 140, 30]);
    assert.equal(by["2026-11-09"].counted, 160 + 30);
    assert.equal(by["2026-11-10"].input, 100);
    assert.equal(by["2026-11-10"].worktree, "948");
    assert.equal(by["2026-11-10"].model, "gpt-x");
    assert.equal(by["2026-11-10"].agent, "codex");
  });

  test("a falling total uses last_token_usage and chunks continue from the context", () => {
    const first = parseCodexChunk(meta(ROOT) + turn("m") + count("2026-11-09T10:00:00Z", [100, 0, 10]), {}, ROOT);
    const second = parseCodexChunk(count("2026-11-09T11:00:00Z", [150, 0, 20]) + count("2026-11-09T12:00:00Z", [20, 0, 5], [20, 0, 5]), first.ctx, ROOT);
    assert.equal(second.rows[0].input, 70);
    assert.equal(second.rows[0].output, 15);
  });

  test("foreign projects, garbage and a second session_meta are ignored; no content is kept", () => {
    const foreign = parseCodexChunk(meta("/elsewhere") + turn("m") + count("2026-11-09T10:00:00Z", [5, 0, 5]), {}, ROOT);
    assert.deepEqual(foreign.rows, []);
    assert.equal(foreign.ctx.foreign, true);
    const own = parseCodexChunk(`not json "token_count"\n{"token_count":\n` + meta(ROOT) + meta("/elsewhere", "parent") + turn("m") + line({ type: "response_item", payload: { text: SECRET } }) + count("2026-11-09T10:00:00Z", [5, 0, 5]) + "partial", {}, ROOT);
    assert.equal(own.rows.length, 1);
    assert.equal(own.ctx.session, "s1");
    assert.ok(!JSON.stringify(own).includes(SECRET));
  });
});

describe("Claude subagent parsing", () => {
  const msg = (id, timestamp, u, extra = {}) => line({ type: "assistant", timestamp, cwd: ROOT, sessionId: "x", message: { id, model: "claude-test", usage: u, content: [{ type: "text", text: SECRET }] }, ...extra });
  const u = { input_tokens: 2, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 100 };

  test("counts uncached input, output and cache creation once per message id", () => {
    const text = msg("m1", "2026-11-10T09:00:00Z", u) + msg("m1", "2026-11-10T09:00:00Z", u) + msg("m2", "2026-11-10T09:01:00Z", u)
      + line({ type: "user", message: { content: SECRET } }) + msg("m3", "2026-11-10T09:02:00Z", u, { cwd: "/other" }) + "garbage\n";
    const { rows, ctx } = parseClaudeChunk(text, {}, ROOT, "abc");
    assert.equal(rows.length, 1);
    assert.deepEqual([rows[0].input, rows[0].output, rows[0].cache_creation, rows[0].cache_read, rows[0].counted, rows[0].messages], [4, 20, 10, 200, 34, 2]);
    assert.equal(rows[0].agent_id, "abc");
    assert.ok(!JSON.stringify({ rows, ctx }).includes(SECRET));
    // A repeated id in a later chunk is still recognised.
    assert.equal(parseClaudeChunk(msg("m2", "2026-11-10T09:01:00Z", u), ctx, ROOT, "abc").rows.length, 0);
  });
});

describe("importer", () => {
  function fixture() {
    const dir = mkdtempSync(join(tmpdir(), "mcr-tokens-"));
    const codex = join(dir, "codex"), claude = join(dir, "claude"), project = join(dir, "project");
    mkdirSync(join(codex, "2026", "11", "10"), { recursive: true });
    mkdirSync(join(claude, "sess", "subagents"), { recursive: true });
    mkdirSync(join(project, "ai-log"), { recursive: true });
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys=ON");
    const store = new TokenSourceStore({ db });
    const importer = new TokenSourceImporter({ store, root: project, hostRoot: ROOT, codexDir: codex, claudeDir: claude });
    return { dir, codex, claude, project, store, importer, db };
  }

  test("is incremental, restart-safe and keeps appended data", async () => {
    const f = fixture();
    try {
      const file = join(f.codex, "2026", "11", "10", "rollout-a.jsonl");
      writeFileSync(file, meta(ROOT) + turn("m") + count("2026-11-10T10:00:00Z", [100, 0, 10]));
      await f.importer.scan();
      await f.importer.scan();
      assert.equal(f.store.byDay().get("2026-11-10").codex, 110);
      appendFileSync(file, count("2026-11-10T11:00:00Z", [150, 0, 20]) + "partial-line-without-newline");
      const restarted = new TokenSourceImporter({ store: f.store, root: f.project, hostRoot: ROOT, codexDir: f.codex, claudeDir: f.claude });
      await restarted.scan();
      await restarted.scan();
      assert.equal(f.store.byDay().get("2026-11-10").codex, 170);
      // A replaced, shorter file is imported again from its start without keeping the old contribution.
      writeFileSync(file, meta(ROOT) + turn("m") + count("2026-11-10T10:00:00Z", [7, 0, 3]));
      await restarted.scan();
      assert.equal(f.store.byDay().get("2026-11-10").codex, 10);
      assert.ok(!JSON.stringify(f.db.prepare("SELECT * FROM token_source_files").all()).includes(SECRET));
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });

  for (const linked of [false, true]) test(`foreign sessions are skipped; subagents covered by the ai-log are not counted twice${linked ? " (ai-log as a link)" : ""}`, async () => {
    const f = fixture();
    try {
      writeFileSync(join(f.codex, "2026", "11", "10", "rollout-b.jsonl"), meta("/elsewhere") + count("2026-11-10T10:00:00Z", [100, 0, 10]));
      const m = (id) => line({ type: "assistant", timestamp: "2026-11-10T09:00:00Z", cwd: ROOT, message: { id, model: "claude-test", usage: { input_tokens: 1, output_tokens: 9 } } });
      writeFileSync(join(f.claude, "sess", "subagents", "agent-aaa1.jsonl"), m("m1"));
      writeFileSync(join(f.claude, "sess", "subagents", "agent-bbb2.jsonl"), m("m2"));
      writeFileSync(join(f.claude, "sess", "agent-ccc3.jsonl"), m("m3")); // not a subagent folder
      // One answer at the top (older layout), one in the folder of its day.
      writeFileSync(join(f.project, "ai-log", "20261110-100001-subagent-2-claude-code.md"), "```yaml\nagent_id: bbb2\n```\nbody\n");
      const folder = join(f.project, "ai-log", "2026", "11", "10");
      mkdirSync(folder, { recursive: true });
      writeFileSync(join(folder, "20261110-100000-subagent-1-claude-code.md"), "```yaml\nagent_id: aaa1\ntokens:\n  input: 1\n  output: 8\n```\nbody\n");
      // An answer outside, linked into both places, covers nothing: ccc4 is counted from its transcript.
      writeFileSync(join(f.claude, "sess", "subagents", "agent-ccc4.jsonl"), m("m4"));
      const canary = join(f.project, "canary.md");
      writeFileSync(canary, "```yaml\nagent_id: bbb2\ntokens:\n  input: 1\n  output: 8\n```\nbody\n");
      symlinkSync(canary, join(f.project, "ai-log", "20261110-100002-subagent-3-claude-code.md"));
      symlinkSync(canary, join(folder, "20261110-100003-subagent-4-claude-code.md"));
      if (linked) {
        renameSync(join(f.project, "ai-log"), join(f.project, "volume"));
        symlinkSync(join(f.project, "volume"), join(f.project, "ai-log"));
      }
      await f.importer.scan();
      const day = f.store.byDay().get("2026-11-10");
      assert.equal(day.codex, undefined);
      assert.equal(day.claude, 20); // bbb2 and ccc4: aaa1 is already in the ai-log
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });
});

describe("late ai-log tokens", () => {
  test("a subagent answer that gets its tokens block later is not counted twice", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-late-"));
    try {
      const claude = join(dir, "claude"), project = join(dir, "project"), log = join(project, "ai-log");
      mkdirSync(join(claude, "sess", "subagents"), { recursive: true });
      mkdirSync(log, { recursive: true });
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db });
      const importer = new TokenSourceImporter({ store, root: project, hostRoot: ROOT, claudeDir: claude });
      writeFileSync(join(claude, "sess", "subagents", "agent-aaa1.jsonl"), line({ type: "assistant", timestamp: "2026-11-10T09:00:00Z", cwd: ROOT, message: { id: "m1", model: "claude-test", usage: { input_tokens: 1, output_tokens: 9 } } }));
      const answer = join(log, "20261110-100000-subagent-1-claude-code.md");
      writeFileSync(answer, "```yaml\nagent_id: aaa1\n```\nbody\n");
      await importer.scan();
      assert.equal(store.byDay().get("2026-11-10").claude, 10);
      // Unchanged answer: no new read; the tokens block arrives later.
      await importer.scan();
      writeFileSync(answer, "```yaml\nagent_id: aaa1\ntokens:\n  input: 1\n  output: 8\n```\nbody and more\n");
      await importer.scan();
      assert.equal(store.byDay().get("2026-11-10")?.claude ?? 0, 0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("daily series", () => {
  test("only a readable mounted scan establishes coverage for idle Codex days", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-scan-"));
    const db = new DatabaseSync(":memory:");
    try {
      const store = new TokenSourceStore({ db });
      const codexDir = join(dir, "sessions");
      const importer = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir });
      await importer.scan();
      assert.equal(store.scanDays.codex, null);
      const folder = join(codexDir, "2026", "11", "01");
      mkdirSync(folder, { recursive: true });
      const file = join(folder, "rollout-test.jsonl");
      writeFileSync(file, meta(ROOT));
      await importer.scan();
      assert.match(store.scanDays.codex, /^\d{4}-\d{2}-\d{2}$/);
      appendFileSync(file, turn("test"));
      importer.readNew = () => { throw new Error("unreadable"); };
      await importer.scan();
      assert.equal(store.scanDays.codex, null);
    } finally { db.close(); rmSync(dir, { recursive: true, force: true }); }
  });

  test("hasAgent tells whether a Codex source was imported", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-has-"));
    try {
      mkdirSync(join(dir, "codex"), { recursive: true });
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db });
      await new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir: join(dir, "codex") }).scan();
      assert.equal(store.hasAgent("codex"), false);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("without Codex sources the ai-log Codex numbers stay", () => {
    const history = { report: () => ({ first_day: "2026-11-09", last_day: "2026-11-09" }), dailyRows: () => [{ day: "2026-11-09", agent: "codex", counted: 77, missing: 0, client_prompts: 0 }] };
    const day = (sources, flag) => historyDailySeries(history, null, new Date("2026-11-09T12:00:00Z"), sources, flag).log[0].tokens.codex;
    assert.equal(day(new Map(), false), 77);
    assert.equal(day(new Map(), true), 0);
  });

  const history = { report: () => ({ first_day: "2026-11-08", last_day: "2026-11-09" }),
    dailyRows: () => [
      { day: "2026-11-09", agent: "claude", counted: 1000, missing: 0, client_prompts: 1 },
      { day: "2026-11-09", agent: "codex", counted: 999999, missing: 3, client_prompts: 0 },
    ] };

  test("Codex comes only from the sources, Claude adds subagent usage, source-only days appear", () => {
    const sources = new Map([["2026-11-09", { codex: 50, claude: 25 }], ["2026-11-10", { codex: 7 }]]);
    const series = historyDailySeries(history, null, new Date("2026-11-10T12:00:00Z"), sources);
    const by = Object.fromEntries(series.log.map((d) => [d.day, d]));
    assert.deepEqual(series.days, ["2026-11-08", "2026-11-09", "2026-11-10"]);
    assert.equal(by["2026-11-09"].tokens.codex, 50);
    assert.equal(by["2026-11-09"].tokens.claude, 1025);
    assert.equal(by["2026-11-09"].missing, 0);
    assert.equal(by["2026-11-10"].tokens.codex, 7);
    assert.equal(by["2026-11-08"].gap, true);
  });
});

describe("Claude worktree transcripts (opt-in)", () => {
  test("only this project's worktree folders are read, and only when configured", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-wt-"));
    try {
      const projects = join(dir, "projects"), project = join(dir, "project");
      const mine = join(projects, `${ROOT.replace(/[^A-Za-z0-9]/g, "-")}--cache-worktrees-948`, "sess", "subagents");
      const other = join(projects, "-host-other--cache-worktrees-1", "sess", "subagents");
      mkdirSync(mine, { recursive: true });
      mkdirSync(other, { recursive: true });
      mkdirSync(join(project, "ai-log"), { recursive: true });
      const m = (id) => line({ type: "assistant", timestamp: "2026-11-10T09:00:00Z", cwd: `${ROOT}/.cache/worktrees/948`, message: { id, model: "claude-test", usage: { input_tokens: 1, output_tokens: 9 } } });
      writeFileSync(join(mine, "agent-w1.jsonl"), m("a"));
      writeFileSync(join(other, "agent-w2.jsonl"), m("b"));
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db });
      await new TokenSourceImporter({ store, root: project, hostRoot: ROOT }).scan();
      assert.equal(store.byDay().size, 0);
      await new TokenSourceImporter({ store, root: project, hostRoot: ROOT, claudeWorktreesDir: projects }).scan();
      assert.equal(store.byDay().get("2026-11-10").claude, 10);
      assert.equal(store.rows()[0].worktree, "948");
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("worktree folder safety, coverage and scrubbing", () => {
  const m = (id) => line({ type: "assistant", timestamp: "2026-11-10T09:00:00Z", cwd: ROOT, message: { id, model: "claude-test", usage: { input_tokens: 1, output_tokens: 9 } } });
  const prefix = `${ROOT.replace(/[^A-Za-z0-9]/g, "-")}--cache-worktrees-`;
  const memory = (hostRoot) => { const db = new DatabaseSync(":memory:"); db.exec("PRAGMA foreign_keys=ON"); return { db, store: new TokenSourceStore({ db, hostRoot }) }; };

  test("symlinked folders and files and traversal-like names are not followed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-wt-safe-"));
    try {
      const projects = join(dir, "projects"), outside = join(dir, "outside", "sess", "subagents"), project = join(dir, "project");
      mkdirSync(outside, { recursive: true });
      mkdirSync(join(project, "ai-log"), { recursive: true });
      writeFileSync(join(outside, "agent-out1.jsonl"), m("o"));
      mkdirSync(projects, { recursive: true });
      symlinkSync(join(dir, "outside"), join(projects, `${prefix}link`));
      const real = join(projects, `${prefix}..`, "sess", "subagents");
      mkdirSync(real, { recursive: true });
      writeFileSync(join(dir, "real.jsonl"), m("r"));
      symlinkSync(join(dir, "real.jsonl"), join(real, "agent-sym1.jsonl"));
      mkdirSync(join(projects, `${prefix}x`, "sess", "subagents"), { recursive: true });
      writeFileSync(join(projects, `${prefix}x`, "sess", "subagents", "agent-ok1.jsonl"), m("k"));
      const { store } = memory(ROOT);
      await new TokenSourceImporter({ store, root: project, hostRoot: ROOT, claudeWorktreesDir: projects }).scan();
      assert.equal(store.byDay().get("2026-11-10").claude, 10); // only agent-ok1
      assert.deepEqual(store.paths().map((p) => p.split("/").at(-1)), ["agent-ok1.jsonl"]);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("worktree subagents already in the ai-log are not counted twice", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-wt-cov-"));
    try {
      const projects = join(dir, "projects"), project = join(dir, "project");
      const sub = join(projects, `${prefix}1`, "sess", "subagents");
      mkdirSync(sub, { recursive: true });
      mkdirSync(join(project, "ai-log"), { recursive: true });
      writeFileSync(join(sub, "agent-cov1.jsonl"), m("c"));
      writeFileSync(join(project, "ai-log", "20261110-100000-subagent-1-claude-code.md"), "```yaml\nagent_id: cov1\ntokens:\n  input: 1\n  output: 8\n```\nbody\n");
      const { store } = memory(ROOT);
      await new TokenSourceImporter({ store, root: project, hostRoot: ROOT, claudeWorktreesDir: projects }).scan();
      assert.equal(store.byDay().get("2026-11-10")?.claude ?? 0, 0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("a missing or empty Codex mount is not available even when old rows exist", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-codex-mount-"));
    try {
      const codex = join(dir, "codex");
      mkdirSync(join(codex, "2026", "11", "10"), { recursive: true });
      const file = join(codex, "2026", "11", "10", "rollout-a.jsonl");
      writeFileSync(file, meta(ROOT) + turn("m") + count("2026-11-10T10:00:00Z", [100, 0, 10]));
      const { store } = memory(ROOT);
      const importer = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir: codex });
      await importer.scan();
      assert.equal(store.codexAvailable(), true);
      assert.equal(store.byDay().get("2026-11-10").codex, 110);
      rmSync(file);
      await importer.scan();
      assert.equal(store.hasAgent("codex"), true);
      assert.equal(store.codexAvailable(), false);
      assert.equal(store.byDay().get("2026-11-10")?.codex, undefined); // old rows never add to the ai-log fallback
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("stored contexts lose the raw cwd at start, keep the worktree name and stay idempotent", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys=ON");
    new TokenSourceStore({ db, hostRoot: ROOT });
    const put = db.prepare("INSERT INTO token_source_files(path,size,mtime_ms,offset,ctx) VALUES(?,?,?,?,?)");
    put.run("a", 1, 1, 1, JSON.stringify({ session: "s", cwd: `${ROOT}/.cache/worktrees/948/mcr`, model: "m" }));
    put.run("b", 1, 1, 1, JSON.stringify({ session: "s", cwd: "/home/other/secret-project", foreign: true }));
    put.run("c", 1, 1, 1, JSON.stringify({ session: "s", tree: "5" }));
    for (let i = 0; i < 2; i++) {
      new TokenSourceStore({ db, hostRoot: ROOT });
      const ctx = Object.fromEntries(db.prepare("SELECT path,ctx FROM token_source_files").all().map((r) => [r.path, JSON.parse(r.ctx)]));
      assert.equal(ctx.a.tree, "948");
      assert.equal(ctx.b.foreign, true);
      assert.equal(ctx.c.tree, "5");
      assert.ok(!db.prepare("SELECT group_concat(ctx) c FROM token_source_files").get().c.includes("cwd"));
    }
  });
});

describe("cached input per day (K-08, #2297)", () => {
  test("Codex session spanning two Berlin days reports daily cached deltas and leaves token_usage_record unread", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-cached-codex-"));
    try {
      const codex = join(dir, "codex");
      mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
      const file = join(codex, "2026", "12", "15", "rollout-two-days.jsonl");
      // Real record shape (numbers only); real rollout files emit token_usage_record immediately before token_count.
      const day1Duplicate = line({
        timestamp: "2026-12-15T21:50:38.938Z",
        type: "token_usage_record",
        payload: { input_tokens: 57915, cached_input_tokens: 24394, cache_write_input_tokens: 0, output_tokens: 215 },
      });
      const day1Count = line({
        timestamp: "2026-12-15T21:50:38.939Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: { input_tokens: 57915, cached_input_tokens: 24394, cache_write_input_tokens: 0, output_tokens: 215, reasoning_output_tokens: 0, total_tokens: 58130 },
            last_token_usage: { input_tokens: 33518, cached_input_tokens: 24394, cache_write_input_tokens: 0, output_tokens: 137 },
          },
        },
      });
      const day2Duplicate = line({
        timestamp: "2026-12-16T08:15:00.000Z",
        type: "token_usage_record",
        payload: { input_tokens: 200000, cached_input_tokens: 190000, cache_write_input_tokens: 0, output_tokens: 500 },
      });
      const day2Count = line({
        timestamp: "2026-12-16T08:15:00.001Z",
        type: "event_msg",
        payload: {
          type: "token_count",
          info: {
            total_token_usage: { input_tokens: 257915, cached_input_tokens: 214394, cache_write_input_tokens: 0, output_tokens: 715, reasoning_output_tokens: 0, total_tokens: 258630 },
            last_token_usage: { input_tokens: 200000, cached_input_tokens: 190000, cache_write_input_tokens: 0, output_tokens: 500 },
          },
        },
      });
      writeFileSync(file, meta(`${ROOT}/.cache/worktrees/2297`) + turn("gpt-5.2-codex") + day1Duplicate + day1Count + day2Duplicate + day2Count);
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT });
      await new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir: codex }).scan();

      // Existing byDay() shape stays unchanged; dailyUsage() carries cached beside counted.
      assert.equal(store.byDay().get("2026-12-15").codex, 33736);
      assert.equal(store.byDay().get("2026-12-16").codex, 10500);
      assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 33736, cached: 24394 });
      assert.deepEqual(store.dailyUsage().get("2026-12-16").codex, { counted: 10500, cached: 190000 });

      const history = { report: () => ({ first_day: "2026-12-15", last_day: "2026-12-16" }), dailyRows: () => [] };
      const series = historyDailySeries(history, null, new Date("2026-12-16T12:00:00Z"), store.dailyUsage(), store.codexAvailable());
      const by = Object.fromEntries(series.log.map((d) => [d.day, d]));
      assert.equal(by["2026-12-15"].tokens.codex, 33736);
      assert.equal(by["2026-12-15"].cached.codex, 24394);
      assert.equal(by["2026-12-16"].tokens.codex, 10500);
      assert.equal(by["2026-12-16"].cached.codex, 190000);
      assert.equal(by["2026-12-15"].cached.claude, null);
      assert.equal(by["2026-12-15"].cached.ollama, null);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("Claude sums cache_read from transcripts and rollups; local models and wrapper log fallback keep cached null", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-cached-sources-"));
    try {
      const codex = join(dir, "codex"), claude = join(dir, "claude"), project = join(dir, "project");
      mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
      mkdirSync(join(claude, "sess", "subagents"), { recursive: true });
      mkdirSync(join(project, "ai-log"), { recursive: true });
      writeFileSync(join(claude, "sess", "subagents", "agent-sub1.jsonl"), line({
        type: "assistant",
        timestamp: "2026-12-15T10:00:00Z",
        cwd: ROOT,
        message: { id: "m1", model: "claude-sonnet-4-5", usage: { input_tokens: 2, output_tokens: 10, cache_creation_input_tokens: 5, cache_read_input_tokens: 200 } },
      }));
      // A local model running in the Codex harness maps to ollama and never reports cached input.
      writeFileSync(join(codex, "2026", "12", "15", "rollout-local.jsonl"), meta(ROOT) + turn("qwen3:8b") + count("2026-12-15T11:00:00Z", [100, 40, 10]));
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT });
      await new TokenSourceImporter({ store, root: project, hostRoot: ROOT, codexDir: codex, claudeDir: claude }).scan();

      assert.deepEqual(store.dailyUsage().get("2026-12-15").claude, { counted: 17, cached: 200 });
      assert.deepEqual(store.dailyUsage().get("2026-12-15").ollama, { counted: 70, cached: null });

      const history = {
        report: () => ({ first_day: "2026-12-15", last_day: "2026-12-15" }),
        dailyRows: () => [
          { day: "2026-12-15", agent: "claude", counted: 1000, cache_read: 5000, missing: 0, client_prompts: 1 },
          { day: "2026-12-15", agent: "codex", counted: 77, cached_input: 500, missing: 0, client_prompts: 0 },
        ],
      };
      // Without Codex session sources (codexFromSources=false), wrapper log fallback keeps Codex fresh tokens and cached null.
      const series = historyDailySeries(history, null, new Date("2026-12-15T12:00:00Z"), store.dailyUsage(), false);
      const day = series.log[0];
      assert.deepEqual(day.tokens, { claude: 1017, codex: 77, agy: null, ollama: 70 });
      assert.deepEqual(day.cached, { claude: 5200, codex: null, agy: null, ollama: null });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("omitted cache counter stays null while explicit zero stays 0 for Codex and Claude", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-cached-presence-"));
    try {
      const codex = join(dir, "codex"), claude = join(dir, "claude"), project = join(dir, "project");
      mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
      mkdirSync(join(claude, "sess", "subagents"), { recursive: true });
      mkdirSync(join(project, "ai-log"), { recursive: true });
      const codexEvent = (timestamp, total) => line({ timestamp, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: total } } });
      writeFileSync(join(codex, "2026", "12", "15", "rollout-presence.jsonl"), meta(ROOT) + turn("gpt-5.2-codex")
        + codexEvent("2026-12-15T10:00:00Z", { input_tokens: 12, output_tokens: 0 })
        + codexEvent("2026-12-16T10:00:00Z", { input_tokens: 24, cached_input_tokens: 0, output_tokens: 0 }));
      const claudeEvent = (id, timestamp, u) => line({ type: "assistant", timestamp, cwd: ROOT, message: { id, model: "claude-sonnet-4-5", usage: u } });
      writeFileSync(join(claude, "sess", "subagents", "agent-sub1.jsonl"),
        claudeEvent("m1", "2026-12-15T10:00:00Z", { input_tokens: 10, output_tokens: 2 })
        + claudeEvent("m2", "2026-12-16T10:00:00Z", { input_tokens: 10, output_tokens: 2, cache_read_input_tokens: 0 }));
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT });
      await new TokenSourceImporter({ store, root: project, hostRoot: ROOT, codexDir: codex, claudeDir: claude }).scan();

      assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 12, cached: null });
      assert.deepEqual(store.dailyUsage().get("2026-12-15").claude, { counted: 12, cached: null });
      assert.deepEqual(store.dailyUsage().get("2026-12-16").codex, { counted: 12, cached: 0 });
      assert.deepEqual(store.dailyUsage().get("2026-12-16").claude, { counted: 12, cached: 0 });

      const history = { report: () => ({ first_day: "2026-12-15", last_day: "2026-12-16" }), dailyRows: () => [] };
      const series = historyDailySeries(history, null, new Date("2026-12-16T12:00:00Z"), store.dailyUsage(), store.codexAvailable());
      const by = Object.fromEntries(series.log.map((d) => [d.day, d]));
      assert.deepEqual(by["2026-12-15"].cached, { claude: null, codex: null, agy: null, ollama: null });
      assert.deepEqual(by["2026-12-16"].cached, { claude: 0, codex: 0, agy: null, ollama: null });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("mixed day sums reported cache values while records omitting the field add nothing", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-cached-mixed-"));
    try {
      const codex = join(dir, "codex"), claude = join(dir, "claude"), project = join(dir, "project");
      mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
      mkdirSync(join(claude, "sess", "subagents"), { recursive: true });
      mkdirSync(join(project, "ai-log"), { recursive: true });
      const codexEvent = (timestamp, total) => line({ timestamp, type: "event_msg", payload: { type: "token_count", info: { total_token_usage: total } } });
      writeFileSync(join(codex, "2026", "12", "15", "rollout-mixed.jsonl"), meta(ROOT) + turn("gpt-5.2-codex")
        + codexEvent("2026-12-15T09:00:00Z", { input_tokens: 12, output_tokens: 0 })
        + codexEvent("2026-12-15T10:00:00Z", { input_tokens: 112, cached_input_tokens: 40, output_tokens: 5 })
        + codexEvent("2026-12-15T11:00:00Z", { input_tokens: 122, output_tokens: 5 }));
      const claudeEvent = (id, timestamp, u) => line({ type: "assistant", timestamp, cwd: ROOT, message: { id, model: "claude-sonnet-4-5", usage: u } });
      writeFileSync(join(claude, "sess", "subagents", "agent-mix1.jsonl"),
        claudeEvent("m1", "2026-12-15T09:00:00Z", { input_tokens: 12, output_tokens: 0 })
        + claudeEvent("m2", "2026-12-15T10:00:00Z", { input_tokens: 5, output_tokens: 3, cache_read_input_tokens: 75 })
        + claudeEvent("m3", "2026-12-16T09:00:00Z", { input_tokens: 4, output_tokens: 0 })
        + claudeEvent("m4", "2026-12-16T10:00:00Z", { input_tokens: 6, output_tokens: 0, cache_read_input_tokens: 0 }));
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT });
      await new TokenSourceImporter({ store, root: project, hostRoot: ROOT, codexDir: codex, claudeDir: claude }).scan();

      assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 77, cached: 40 });
      assert.deepEqual(store.dailyUsage().get("2026-12-15").claude, { counted: 20, cached: 75 });
      assert.deepEqual(store.dailyUsage().get("2026-12-16").claude, { counted: 10, cached: 0 });
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("Codex fresh totals match the unchanged main-line calculation across omitted, zero and positive cached counters", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-codex-fresh-parity-"));
    try {
      const codex = join(dir, "codex");
      mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
      const codexEvent = (timestamp, total, last) => line({
        timestamp,
        type: "event_msg",
        payload: { type: "token_count", info: last ? { total_token_usage: total, last_token_usage: last } : { total_token_usage: total } },
      });
      // Hand derivation under the unchanged main-line rule (omitted cached_input_tokens -> 0 in total/delta/reset):
      // 2026-12-15:
      //   1) omitted cache: total (20, 0, 4) - (0, 0, 0) = delta (20, 0, 4) -> fresh max(0, 20-0)+4 = 24; state.total = (20, 0, 4)
      //   2) zero cache:    total (50, 0, 10) - (20, 0, 4) = delta (30, 0, 6) -> fresh max(0, 30-0)+6 = 36; state.total = (50, 0, 10)
      //   3) positive:      total (150, 60, 15) - (50, 0, 10) = delta (100, 60, 5) -> fresh max(0, 100-60)+5 = 45; state.total = (150, 60, 15)
      //   Day total: fresh 24 + 36 + 45 = 105; cached 0 + 0 + 60 = 60.
      // 2026-12-16:
      //   4) omitted after positive with last_token_usage: total (180, 0, 20) - (150, 60, 15) has cache delta -60 < 0
      //      -> reset uses last (30, 0, 5) -> fresh max(0, 30-0)+5 = 35; state.total = (180, 0, 20);
      //      cached baseline stays 60 (#2311).
      //   5) omitted after reset: total (210, 0, 25) - (180, 0, 20) = delta (30, 0, 5) -> fresh max(0, 30-0)+5 = 35;
      //      state.total = (210, 0, 25); cached baseline stays 60.
      //   Day total: fresh 35 + 35 = 70; cached null (no record on this day reported cached_input_tokens).
      // 2026-12-17:
      //   6) positive after omissions: total (310, 70, 35) - (210, 0, 25) = delta (100, 70, 10) ->
      //      fresh max(0, 100-70)+10 = 40; state.total = (310, 70, 35); cached delta 70 - 60 = 10, baseline 70.
      //   7) omitted after positive without last_token_usage: total (330, 0, 40) - (310, 70, 35) has cache delta -70 < 0
      //      -> reset uses {} -> delta (0, 0, 0), skipped -> fresh +0; state.total = (330, 0, 40);
      //      cached baseline stays 70.
      //   8) explicit zero after omission: total (350, 0, 45) - (330, 0, 40) = delta (20, 0, 5) ->
      //      fresh max(0, 20-0)+5 = 25; state.total = (350, 0, 45); cached 0 < 70 resets baseline to 0 (no last -> +0).
      //   Day total: fresh 40 + 0 + 25 = 65; cached 10 + 0 + 0 = 10.
      // 2026-12-18:
      //   9) explicit zero only: total (370, 0, 50) - (350, 0, 45) = delta (20, 0, 5) -> fresh max(0, 20-0)+5 = 25; state.total = (370, 0, 50)
      //   Day total: fresh 25; cached 0.
      writeFileSync(join(codex, "2026", "12", "15", "rollout-fresh-parity.jsonl"), meta(ROOT) + turn("gpt-5.2-codex")
        + codexEvent("2026-12-15T10:00:00Z", { input_tokens: 20, output_tokens: 4 })
        + codexEvent("2026-12-15T11:00:00Z", { input_tokens: 50, cached_input_tokens: 0, output_tokens: 10 })
        + codexEvent("2026-12-15T12:00:00Z", { input_tokens: 150, cached_input_tokens: 60, output_tokens: 15 })
        + codexEvent("2026-12-16T10:00:00Z", { input_tokens: 180, output_tokens: 20 }, { input_tokens: 30, output_tokens: 5 })
        + codexEvent("2026-12-16T11:00:00Z", { input_tokens: 210, output_tokens: 25 })
        + codexEvent("2026-12-17T10:00:00Z", { input_tokens: 310, cached_input_tokens: 70, output_tokens: 35 })
        + codexEvent("2026-12-17T11:00:00Z", { input_tokens: 330, output_tokens: 40 })
        + codexEvent("2026-12-17T12:00:00Z", { input_tokens: 350, cached_input_tokens: 0, output_tokens: 45 })
        + codexEvent("2026-12-18T10:00:00Z", { input_tokens: 370, cached_input_tokens: 0, output_tokens: 50 }));
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT });
      await new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir: codex }).scan();

      assert.equal(store.byDay().get("2026-12-15").codex, 105);
      assert.equal(store.byDay().get("2026-12-16").codex, 70);
      assert.equal(store.byDay().get("2026-12-17").codex, 65);
      assert.equal(store.byDay().get("2026-12-18").codex, 25);
      assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 105, cached: 60 });
      assert.deepEqual(store.dailyUsage().get("2026-12-16").codex, { counted: 70, cached: null });
      assert.deepEqual(store.dailyUsage().get("2026-12-17").codex, { counted: 65, cached: 10 });
      assert.deepEqual(store.dailyUsage().get("2026-12-18").codex, { counted: 25, cached: 0 });

      const history = { report: () => ({ first_day: "2026-12-15", last_day: "2026-12-18" }), dailyRows: () => [] };
      const series = historyDailySeries(history, null, new Date("2026-12-18T12:00:00Z"), store.dailyUsage(), store.codexAvailable());
      const by = Object.fromEntries(series.log.map((d) => [d.day, d]));
      assert.equal(by["2026-12-15"].tokens.codex, 105);
      assert.equal(by["2026-12-16"].tokens.codex, 70);
      assert.equal(by["2026-12-17"].tokens.codex, 65);
      assert.equal(by["2026-12-18"].tokens.codex, 25);
      assert.equal(by["2026-12-15"].cached.codex, 60);
      assert.equal(by["2026-12-16"].cached.codex, null);
      assert.equal(by["2026-12-17"].cached.codex, 10);
      assert.equal(by["2026-12-18"].cached.codex, 0);
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });

  test("old stored rows without cache presence keep fresh counts unchanged; zero cache becomes null, positive stays reported", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys=ON");
    db.exec(`
      CREATE TABLE token_source_files(path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime_ms INTEGER NOT NULL, offset INTEGER NOT NULL, ctx TEXT NOT NULL);
      CREATE TABLE token_source_daily(
        path TEXT NOT NULL REFERENCES token_source_files(path) ON DELETE CASCADE, day TEXT NOT NULL, agent TEXT NOT NULL,
        model TEXT NOT NULL, worktree TEXT NOT NULL, agent_id TEXT NOT NULL,
        input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_creation INTEGER NOT NULL,
        reasoning INTEGER NOT NULL, counted INTEGER NOT NULL, messages INTEGER NOT NULL,
        PRIMARY KEY(path,day,agent,model,worktree)
      );
      CREATE TABLE token_source_covered(name TEXT PRIMARY KEY, agent_id TEXT);
    `);
    db.prepare("INSERT INTO token_source_files(path,size,mtime_ms,offset,ctx) VALUES(?,?,?,?,?)").run("codex:old.jsonl", 10, 1, 10, "{}");
    const put = db.prepare("INSERT INTO token_source_daily(path,day,agent,model,worktree,agent_id,input,output,cache_read,cache_creation,reasoning,counted,messages) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)");
    put.run("codex:old.jsonl", "2026-12-14", "codex", "gpt-5.2-codex", "", "", 12, 0, 0, 0, 0, 12, 1);
    put.run("codex:old.jsonl", "2026-12-15", "codex", "gpt-5.2-codex", "", "", 100, 10, 40, 0, 0, 70, 1);
    put.run("codex:old.jsonl", "2026-12-14", "claude", "claude-sonnet-4-5", "", "", 15, 0, 0, 0, 0, 15, 1);

    const store = new TokenSourceStore({ db, hostRoot: ROOT });
    // Repeated initialisation stays idempotent once the presence column exists.
    new TokenSourceStore({ db, hostRoot: ROOT });
    assert.equal(store.byDay().get("2026-12-14").codex, 12);
    assert.equal(store.byDay().get("2026-12-15").codex, 70);
    assert.equal(store.byDay().get("2026-12-14").claude, 15);
    assert.deepEqual(store.dailyUsage().get("2026-12-14").codex, { counted: 12, cached: null });
    assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 70, cached: 40 });
    assert.deepEqual(store.dailyUsage().get("2026-12-14").claude, { counted: 15, cached: null });
  });
});

describe("Codex cached baseline across omissions (#2311)", () => {
  const codexEvent = (timestamp, total, last) =>
    line({
      timestamp,
      type: "event_msg",
      payload: {
        type: "token_count",
        info: last
          ? { total_token_usage: total, last_token_usage: last }
          : { total_token_usage: total },
      },
    });

  async function importCodex(content, firstDay, lastDay, nowIso) {
    const dir = mkdtempSync(join(tmpdir(), "mcr-cached-baseline-"));
    try {
      const codex = join(dir, "codex");
      mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
      writeFileSync(join(codex, "2026", "12", "15", "rollout-seq.jsonl"), content);
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT });
      await new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir: codex }).scan();
      const history = {
        report: () => ({ first_day: firstDay, last_day: lastDay }),
        dailyRows: () => [],
      };
      const series = historyDailySeries(
        history,
        null,
        new Date(nowIso),
        store.dailyUsage(),
        store.codexAvailable(),
      );
      return {
        days: series.days,
        rows: store.rows(),
        byDay: store.byDay(),
        daily: store.dailyUsage(),
        series: Object.fromEntries(series.log.map((d) => [d.day, d])),
      };
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  }

  test("reviewer sequence (input 100/110/120, cached 60/omitted/70) contributes 60, 0, 10 and keeps fresh unchanged", async () => {
    // Hand derivation (chunk-by-chunk, no last_token_usage, output 0):
    //   1) total (100, 60, 0) - before (0, 0, 0) = delta (100, 60, 0):
    //      fresh:  max(0, 100 - 60) + 0 = 40; state.total = (100, 60, 0).
    //      cached: 60 - 0 = 60, reported = true; baseline = 60.
    //   2) total (110, omitted, 0) - before (100, 60, 0) = (10, -60, 0):
    //      fresh:  negative cache delta falls back to last {} -> delta (0, 0, 0), skipped -> +0;
    //              state.total = (110, 0, 0).
    //      cached: omitted with non-falling input -> +0, reported = false; baseline stays 60.
    //   3) total (120, 70, 0) - before (110, 0, 0) = delta (10, 70, 0):
    //      fresh:  max(0, 10 - 70) + 0 = 0; state.total = (120, 70, 0).
    //      cached: 70 - 60 = 10, reported = true; baseline = 70.
    const header = parseCodexChunk(meta(ROOT) + turn("gpt-5.2-codex"), {}, ROOT);
    const e1 = codexEvent("2026-12-15T10:00:00Z", {
      input_tokens: 100,
      cached_input_tokens: 60,
      output_tokens: 0,
    });
    const e2 = codexEvent("2026-12-15T11:00:00Z", {
      input_tokens: 110,
      output_tokens: 0,
    });
    const e3 = codexEvent("2026-12-15T12:00:00Z", {
      input_tokens: 120,
      cached_input_tokens: 70,
      output_tokens: 0,
    });

    const r1 = parseCodexChunk(e1, header.ctx, ROOT);
    assert.equal(r1.rows.length, 1);
    assert.equal(r1.rows[0].cache_read, 60);
    assert.equal(r1.rows[0].cache_read_daily, 60);
    assert.equal(r1.rows[0].cache_read_reported, 1);
    assert.equal(r1.rows[0].counted, 40);

    const r2 = parseCodexChunk(e2, r1.ctx, ROOT);
    assert.equal(r2.rows.length, 0);

    const r3 = parseCodexChunk(e3, r2.ctx, ROOT);
    assert.equal(r3.rows.length, 1);
    assert.equal(r3.rows[0].cache_read, 70);
    assert.equal(r3.rows[0].cache_read_daily, 10);
    assert.equal(r3.rows[0].cache_read_reported, 1);
    assert.equal(r3.rows[0].counted, 0);

    // Same sequence in one chunk: main-line cache_read 60 + 70 = 130, daily cached 60 + 0 + 10 = 70, fresh 40.
    const combined = parseCodexChunk(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2 + e3,
      {},
      ROOT,
    );
    assert.equal(combined.rows.length, 1);
    assert.equal(combined.rows[0].cache_read, 130);
    assert.equal(combined.rows[0].cache_read_daily, 70);
    assert.equal(combined.rows[0].cache_read_reported, 2);
    assert.equal(combined.rows[0].counted, 40);

    // Pre-#2311 persisted ctx without `cached_total` seeds its baseline from `total.cache_read`.
    const legacyCtx = {
      session: "s1",
      tree: "",
      model: "gpt-5.2-codex",
      total: { input: 100, cache_read: 60, cache_creation: 0, output: 0, reasoning: 0 },
    };
    const legacyAfter = parseCodexChunk(e2 + e3, legacyCtx, ROOT);
    assert.equal(legacyAfter.rows.length, 1);
    assert.equal(legacyAfter.rows[0].cache_read, 70);
    assert.equal(legacyAfter.rows[0].cache_read_daily, 10);
    assert.equal(legacyAfter.rows[0].cache_read_reported, 1);
    assert.equal(legacyAfter.rows[0].counted, 0);

    // Across three days with last_token_usage { input_tokens: 10, output_tokens: 0 } on record 2:
    //   2026-12-15: fresh 40, cached 60.
    //   2026-12-16: fresh uses last (10, 0, 0) -> 10; omitted counter leaves baseline 60 -> cached null.
    //   2026-12-17: fresh max(0, 10 - 70) = 0; cached 70 - 60 = 10.
    const acrossDays =
      meta(ROOT) +
      turn("gpt-5.2-codex") +
      codexEvent("2026-12-15T10:00:00Z", {
        input_tokens: 100,
        cached_input_tokens: 60,
        output_tokens: 0,
      }) +
      codexEvent(
        "2026-12-16T10:00:00Z",
        { input_tokens: 110, output_tokens: 0 },
        { input_tokens: 10, output_tokens: 0 },
      ) +
      codexEvent("2026-12-17T10:00:00Z", {
        input_tokens: 120,
        cached_input_tokens: 70,
        output_tokens: 0,
      });
    const out = await importCodex(acrossDays, "2026-12-15", "2026-12-17", "2026-12-17T12:00:00Z");
    assert.deepEqual(out.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.deepEqual(out.daily.get("2026-12-16").codex, { counted: 10, cached: null });
    // visible as on develop: the record has a non-zero main-line delta (input 10); only the cached figure differs (70 there, 10 here)
    assert.deepEqual(out.daily.get("2026-12-17").codex, { counted: 0, cached: 10 });
    assert.equal(out.series["2026-12-15"].tokens.codex, 40);
    assert.equal(out.series["2026-12-15"].cached.codex, 60);
    assert.equal(out.series["2026-12-16"].tokens.codex, 10);
    assert.equal(out.series["2026-12-16"].cached.codex, null);
    assert.equal(out.series["2026-12-17"].tokens.codex, 0);
    assert.equal(out.series["2026-12-17"].cached.codex, 10);
  });

  test("omitted in the first session record keeps baseline at 0 so the first reported value counts in full", async () => {
    // Rule: baseline starts at 0, so the first reported cumulative cached value counts in full
    // (same rule as the first record of a session today).
    // Hand derivation (input 30/100/130, cached omitted/40/55, output 5/10/15):
    //   1) 2026-12-15: total (30, omitted, 5) - (0, 0, 0) = delta (30, 0, 5):
    //      fresh:  max(0, 30 - 0) + 5 = 35; state.total = (30, 0, 5).
    //      cached: omitted -> +0, reported = false; baseline stays 0 -> day cached null.
    //   2) 2026-12-16: total (100, 40, 10) - (30, 0, 5) = delta (70, 40, 5):
    //      fresh:  max(0, 70 - 40) + 5 = 35; state.total = (100, 40, 10).
    //      cached: 40 - 0 = 40 (counted in full), reported = true; baseline = 40.
    //   3) 2026-12-17: total (130, 55, 15) - (100, 40, 10) = delta (30, 15, 5):
    //      fresh:  max(0, 30 - 15) + 5 = 20; state.total = (130, 55, 15).
    //      cached: 55 - 40 = 15, reported = true; baseline = 55.
    const e1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 30, output_tokens: 5 });
    const e2 = codexEvent("2026-12-16T10:00:00Z", {
      input_tokens: 100,
      cached_input_tokens: 40,
      output_tokens: 10,
    });
    const e3 = codexEvent("2026-12-17T10:00:00Z", {
      input_tokens: 130,
      cached_input_tokens: 55,
      output_tokens: 15,
    });

    const header = parseCodexChunk(meta(ROOT) + turn("gpt-5.2-codex"), {}, ROOT);
    const r1 = parseCodexChunk(e1, header.ctx, ROOT);
    const r2 = parseCodexChunk(e2, r1.ctx, ROOT);
    const r3 = parseCodexChunk(e3, r2.ctx, ROOT);
    assert.deepEqual(
      [r1.rows[0].cache_read, r1.rows[0].cache_read_reported, r1.rows[0].counted],
      [0, 0, 35],
    );
    assert.deepEqual(
      [r2.rows[0].cache_read, r2.rows[0].cache_read_reported, r2.rows[0].counted],
      [40, 1, 35],
    );
    assert.deepEqual(
      [r3.rows[0].cache_read, r3.rows[0].cache_read_reported, r3.rows[0].counted],
      [15, 1, 20],
    );

    const out = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2 + e3,
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(out.daily.get("2026-12-15").codex, { counted: 35, cached: null });
    assert.deepEqual(out.daily.get("2026-12-16").codex, { counted: 35, cached: 40 });
    assert.deepEqual(out.daily.get("2026-12-17").codex, { counted: 20, cached: 15 });
    assert.equal(out.series["2026-12-15"].tokens.codex, 35);
    assert.equal(out.series["2026-12-15"].cached.codex, null);
    assert.equal(out.series["2026-12-16"].tokens.codex, 35);
    assert.equal(out.series["2026-12-16"].cached.codex, 40);
    assert.equal(out.series["2026-12-17"].tokens.codex, 20);
    assert.equal(out.series["2026-12-17"].cached.codex, 15);
  });

  test("falling totals after an omission start a new cached baseline while preserving fresh counts", async () => {
    // Case 1: falling non-cached total after an omission (session reset with last_token_usage).
    //   1) 2026-12-15: (100, 60, 10) -> fresh 40+10 = 50; cached 60, baseline 60.
    //   2) 2026-12-15: (110, omitted, 12), no last -> fresh (10,-60,2) fallback {} -> +0;
    //      state.total = (110, 0, 12); cached +0, baseline stays 60.
    //   3) 2026-12-16: (25, 15, 4), last (25, 15, 4) -> non-cached fell (25 < 110):
    //      fresh:  last (25, 15, 4) -> max(0, 25 - 15) + 4 = 14; state.total = (25, 15, 4).
    //      cached: last.cached = 15, reported = true; new baseline = 15.
    //   4) 2026-12-16: (60, 35, 9) -> delta (35, 20, 5):
    //      fresh:  max(0, 35 - 20) + 5 = 20; cached: 35 - 15 = 20, baseline = 35.
    //   Totals: 2026-12-15 fresh 50, cached 60; 2026-12-16 fresh 34, cached 35.
    const resetWithCache =
      meta(ROOT) +
      turn("gpt-5.2-codex") +
      codexEvent("2026-12-15T10:00:00Z", {
        input_tokens: 100,
        cached_input_tokens: 60,
        output_tokens: 10,
      }) +
      codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 12 }) +
      codexEvent(
        "2026-12-16T10:00:00Z",
        { input_tokens: 25, cached_input_tokens: 15, output_tokens: 4 },
        { input_tokens: 25, cached_input_tokens: 15, output_tokens: 4 },
      ) +
      codexEvent("2026-12-16T11:00:00Z", {
        input_tokens: 60,
        cached_input_tokens: 35,
        output_tokens: 9,
      });
    const out1 = await importCodex(
      resetWithCache,
      "2026-12-15",
      "2026-12-16",
      "2026-12-16T12:00:00Z",
    );
    assert.deepEqual(out1.daily.get("2026-12-15").codex, { counted: 50, cached: 60 });
    assert.deepEqual(out1.daily.get("2026-12-16").codex, { counted: 34, cached: 35 });
    assert.equal(out1.series["2026-12-15"].tokens.codex, 50);
    assert.equal(out1.series["2026-12-15"].cached.codex, 60);
    assert.equal(out1.series["2026-12-16"].tokens.codex, 34);
    assert.equal(out1.series["2026-12-16"].cached.codex, 35);

    // Case 2: session reset record itself omits cached_input_tokens -> clears old baseline to 0.
    //   1) 2026-12-15: (100, 60, 10) -> fresh 50, cached 60, baseline 60.
    //   2) 2026-12-16: (20, omitted, 5), last (20, omitted, 5) -> non-cached fell (20 < 100):
    //      fresh:  last (20, 0, 5) -> 25; state.total = (20, 0, 5).
    //      cached: +0, reported = false, baseline reset to 0 -> day cached null.
    //   3) 2026-12-17: (90, 70, 15) - (20, 0, 5) = (70, 70, 10):
    //      fresh:  max(0, 70 - 70) + 10 = 10.
    //      cached: 70 - 0 = 70 (old session's 60 does not suppress the new session), baseline 70.
    const resetOmittingCache =
      meta(ROOT) +
      turn("gpt-5.2-codex") +
      codexEvent("2026-12-15T10:00:00Z", {
        input_tokens: 100,
        cached_input_tokens: 60,
        output_tokens: 10,
      }) +
      codexEvent(
        "2026-12-16T10:00:00Z",
        { input_tokens: 20, output_tokens: 5 },
        { input_tokens: 20, output_tokens: 5 },
      ) +
      codexEvent("2026-12-17T10:00:00Z", {
        input_tokens: 90,
        cached_input_tokens: 70,
        output_tokens: 15,
      });
    const out2 = await importCodex(
      resetOmittingCache,
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(out2.daily.get("2026-12-15").codex, { counted: 50, cached: 60 });
    assert.deepEqual(out2.daily.get("2026-12-16").codex, { counted: 25, cached: null });
    assert.deepEqual(out2.daily.get("2026-12-17").codex, { counted: 10, cached: 70 });
    assert.equal(out2.series["2026-12-15"].tokens.codex, 50);
    assert.equal(out2.series["2026-12-15"].cached.codex, 60);
    assert.equal(out2.series["2026-12-16"].tokens.codex, 25);
    assert.equal(out2.series["2026-12-16"].cached.codex, null);
    assert.equal(out2.series["2026-12-17"].tokens.codex, 10);
    assert.equal(out2.series["2026-12-17"].cached.codex, 70);

    // Case 3: cached counter falls below preserved baseline while non-cached totals keep rising.
    //   1) 2026-12-15: (100, 60, 10) -> fresh 50, cached 60, baseline 60.
    //   2) 2026-12-15: (110, omitted, 12), no last -> fresh +0, state.total = (110, 0, 12); baseline 60.
    //   3) 2026-12-16: (150, 20, 20), last (40, 15, 8):
    //      fresh:  (150, 20, 20) - (110, 0, 12) = (40, 20, 8) -> max(0, 40 - 20) + 8 = 28.
    //      cached: 20 < baseline 60 -> uses last.cached = 15, reported = true, new baseline = 20.
    //   4) 2026-12-16: (180, 35, 25) - (150, 20, 20) = (30, 15, 5):
    //      fresh:  max(0, 30 - 15) + 5 = 20; cached: 35 - 20 = 15, baseline = 35.
    //   Totals: 2026-12-15 fresh 50, cached 60; 2026-12-16 fresh 48, cached 30.
    const cacheOnlyDrop =
      meta(ROOT) +
      turn("gpt-5.2-codex") +
      codexEvent("2026-12-15T10:00:00Z", {
        input_tokens: 100,
        cached_input_tokens: 60,
        output_tokens: 10,
      }) +
      codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 12 }) +
      codexEvent(
        "2026-12-16T10:00:00Z",
        { input_tokens: 150, cached_input_tokens: 20, output_tokens: 20 },
        { input_tokens: 40, cached_input_tokens: 15, output_tokens: 8 },
      ) +
      codexEvent("2026-12-16T11:00:00Z", {
        input_tokens: 180,
        cached_input_tokens: 35,
        output_tokens: 25,
      });
    const out3 = await importCodex(
      cacheOnlyDrop,
      "2026-12-15",
      "2026-12-16",
      "2026-12-16T12:00:00Z",
    );
    assert.deepEqual(out3.daily.get("2026-12-15").codex, { counted: 50, cached: 60 });
    assert.deepEqual(out3.daily.get("2026-12-16").codex, { counted: 48, cached: 30 });
    assert.equal(out3.series["2026-12-15"].tokens.codex, 50);
    assert.equal(out3.series["2026-12-15"].cached.codex, 60);
    assert.equal(out3.series["2026-12-16"].tokens.codex, 48);
    assert.equal(out3.series["2026-12-16"].cached.codex, 30);
  });

  test("days with only omitted counters stay null while explicit zero and zero-increase reports stay 0", async () => {
    // Hand derivation:
    //   2026-12-15 (all omitted):
    //     1) (20, omitted, 4) -> fresh 24; cached unreported, baseline 0.
    //     2) (50, omitted, 9) - (20, 0, 4) = (30, 0, 5) -> fresh 35; cached unreported, baseline 0.
    //     Day total: fresh 59, cached null.
    //   2026-12-16 (explicit zero then omitted):
    //     3) (70, 0, 12) - (50, 0, 9) = (20, 0, 3) -> fresh 23; cached 0 - 0 = 0 (reported), baseline 0.
    //     4) (90, omitted, 15) - (70, 0, 12) = (20, 0, 3) -> fresh 23; cached unreported, baseline 0.
    //     Day total: fresh 46, cached 0.
    //   2026-12-17 (positive):
    //     5) (150, 40, 20) - (90, 0, 15) = (60, 40, 5) -> fresh max(0, 60 - 40) + 5 = 25;
    //        cached 40 - 0 = 40 (reported), baseline 40.
    //     Day total: fresh 25, cached 40.
    //   2026-12-18 (omitted after positive baseline 40, with last_token_usage):
    //     6) (165, omitted, 23) - (150, 40, 20) = (15, -40, 3) -> uses last (15, 0, 3) -> fresh 18;
    //        state.total = (165, 0, 23); cached unreported, baseline stays 40.
    //     Day total: fresh 18, cached null.
    //   2026-12-19 (reported unchanged 40 after omission -> 0 increase):
    //     7) (185, 40, 28) - (165, 0, 23) = (20, 40, 5) -> fresh max(0, 20 - 40) + 5 = 5;
    //        cached 40 - 40 = 0 (reported), baseline 40.
    //     Day total: fresh 5, cached 0.
    const content =
      meta(ROOT) +
      turn("gpt-5.2-codex") +
      codexEvent("2026-12-15T10:00:00Z", { input_tokens: 20, output_tokens: 4 }) +
      codexEvent("2026-12-15T11:00:00Z", { input_tokens: 50, output_tokens: 9 }) +
      codexEvent("2026-12-16T10:00:00Z", {
        input_tokens: 70,
        cached_input_tokens: 0,
        output_tokens: 12,
      }) +
      codexEvent("2026-12-16T11:00:00Z", { input_tokens: 90, output_tokens: 15 }) +
      codexEvent("2026-12-17T10:00:00Z", {
        input_tokens: 150,
        cached_input_tokens: 40,
        output_tokens: 20,
      }) +
      codexEvent(
        "2026-12-18T10:00:00Z",
        { input_tokens: 165, output_tokens: 23 },
        { input_tokens: 15, output_tokens: 3 },
      ) +
      codexEvent("2026-12-19T10:00:00Z", {
        input_tokens: 185,
        cached_input_tokens: 40,
        output_tokens: 28,
      });

    const out = await importCodex(content, "2026-12-15", "2026-12-19", "2026-12-19T12:00:00Z");
    assert.deepEqual(out.daily.get("2026-12-15").codex, { counted: 59, cached: null });
    assert.deepEqual(out.daily.get("2026-12-16").codex, { counted: 46, cached: 0 });
    assert.deepEqual(out.daily.get("2026-12-17").codex, { counted: 25, cached: 40 });
    assert.deepEqual(out.daily.get("2026-12-18").codex, { counted: 18, cached: null });
    assert.deepEqual(out.daily.get("2026-12-19").codex, { counted: 5, cached: 0 });
    assert.equal(out.series["2026-12-15"].tokens.codex, 59);
    assert.equal(out.series["2026-12-15"].cached.codex, null);
    assert.equal(out.series["2026-12-16"].tokens.codex, 46);
    assert.equal(out.series["2026-12-16"].cached.codex, 0);
    assert.equal(out.series["2026-12-17"].tokens.codex, 25);
    assert.equal(out.series["2026-12-17"].cached.codex, 40);
    assert.equal(out.series["2026-12-18"].tokens.codex, 18);
    assert.equal(out.series["2026-12-18"].cached.codex, null);
    assert.equal(out.series["2026-12-19"].tokens.codex, 5);
    assert.equal(out.series["2026-12-19"].cached.codex, 0);
  });

  test("explicit zero after an omission on separate days stays reported 0 without last_token_usage", async () => {
    // Hand derivation (no last_token_usage, output 0; input 100/110/120, cached 60/omitted/0):
    //   1) 2026-12-15: total (100, 60, 0) - before (0, 0, 0) = delta (100, 60, 0):
    //      fresh:  max(0, 100 - 60) + 0 = 40; state.total = (100, 60, 0).
    //      cached: 60 - 0 = 60, reported = true, baseline = 60.
    //   2) 2026-12-16: total (110, omitted, 0) - before (100, 60, 0) = (10, -60, 0):
    //      fresh:  negative cache delta falls back to last {} -> delta (0, 0, 0), skipped by the
    //              existing all-zero row rule -> no row on day 2 (gap day: tokens/cached null);
    //              state.total = (110, 0, 0).
    //      cached: omitted with non-falling input -> +0, reported = false, baseline stays 60.
    //   3) 2026-12-17: total (120, 0, 0) - before (110, 0, 0) = delta (10, 0, 0):
    //      fresh:  max(0, 10 - 0) + 0 = 10; state.total = (120, 0, 0).
    //      cached: reported 0 < baseline 60 without last_token_usage -> delta 0, reported = true
    //              (cache_read_reported = 1 -> dailyUsage cached 0, not null), baseline = 0.
    const e1 = codexEvent("2026-12-15T10:00:00Z", {
      input_tokens: 100,
      cached_input_tokens: 60,
      output_tokens: 0,
    });
    const e2 = codexEvent("2026-12-16T10:00:00Z", {
      input_tokens: 110,
      output_tokens: 0,
    });
    const e3 = codexEvent("2026-12-17T10:00:00Z", {
      input_tokens: 120,
      cached_input_tokens: 0,
      output_tokens: 0,
    });

    const header = parseCodexChunk(meta(ROOT) + turn("gpt-5.2-codex"), {}, ROOT);
    const r1 = parseCodexChunk(e1, header.ctx, ROOT);
    assert.equal(r1.rows.length, 1);
    assert.deepEqual(
      [r1.rows[0].counted, r1.rows[0].cache_read, r1.rows[0].cache_read_reported],
      [40, 60, 1],
    );
    assert.equal(r1.ctx.cached_total, 60);

    const r2 = parseCodexChunk(e2, r1.ctx, ROOT);
    assert.equal(r2.rows.length, 0);
    assert.equal(r2.ctx.cached_total, 60);

    const r3 = parseCodexChunk(e3, r2.ctx, ROOT);
    assert.equal(r3.rows.length, 1);
    assert.deepEqual(
      [r3.rows[0].counted, r3.rows[0].cache_read, r3.rows[0].cache_read_reported],
      [10, 0, 1],
    );
    assert.equal(r3.ctx.cached_total, 0);

    const out = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2 + e3,
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(out.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.equal(out.daily.get("2026-12-16"), undefined);
    assert.deepEqual(out.daily.get("2026-12-17").codex, { counted: 10, cached: 0 });
    assert.equal(out.series["2026-12-15"].tokens.codex, 40);
    assert.equal(out.series["2026-12-15"].cached.codex, 60);
    assert.equal(out.series["2026-12-16"].gap, true);
    assert.equal(out.series["2026-12-16"].tokens.codex, null);
    assert.equal(out.series["2026-12-16"].cached.codex, null);
    assert.equal(out.series["2026-12-17"].tokens.codex, 10);
    assert.equal(out.series["2026-12-17"].cached.codex, 0);
  });

  test("reset omitting cumulative cached counter ignores last_token_usage.cached_input_tokens and restarts baseline at 0", async () => {
    // Hand derivation (output 0; input 100/20/30, cached 60/omitted/15, reset last cached 10):
    //   1) 2026-12-15: total (100, 60, 0) - before (0, 0, 0) = delta (100, 60, 0):
    //      fresh:  max(0, 100 - 60) + 0 = 40; state.total = (100, 60, 0).
    //      cached: 60 - 0 = 60, reported = true, baseline = 60.
    //   2) 2026-12-16 (reset): total (20, omitted, 0) - before (100, 60, 0) = (-80, -60, 0),
    //      last (20, 10, 0):
    //      fresh:  falling total uses last (20, 10, 0) -> max(0, 20 - 10) + 0 = 10;
    //              state.total = (20, 0, 0).
    //      cached: cumulative counter is omitted -> +0, reported = false (ignores last cached 10);
    //              falling input restarts baseline at 0.
    //   3) 2026-12-17 (or same day 2026-12-16): total (30, 15, 0) - before (20, 0, 0) = (10, 15, 0):
    //      fresh:  max(0, 10 - 15) + 0 = 0; state.total = (30, 15, 0).
    //      cached: 15 - 0 = 15, reported = true, baseline = 15.
    //   New session totals (records 2 + 3): fresh 10 + 0 = 10; cached 0 + 15 = 15 (not 25).
    const e1 = codexEvent("2026-12-15T10:00:00Z", {
      input_tokens: 100,
      cached_input_tokens: 60,
      output_tokens: 0,
    });
    const e2 = codexEvent(
      "2026-12-16T10:00:00Z",
      { input_tokens: 20, output_tokens: 0 },
      { input_tokens: 20, cached_input_tokens: 10, output_tokens: 0 },
    );
    const e3SameDay = codexEvent("2026-12-16T11:00:00Z", {
      input_tokens: 30,
      cached_input_tokens: 15,
      output_tokens: 0,
    });
    const e3NextDay = codexEvent("2026-12-17T10:00:00Z", {
      input_tokens: 30,
      cached_input_tokens: 15,
      output_tokens: 0,
    });

    const header = parseCodexChunk(meta(ROOT) + turn("gpt-5.2-codex"), {}, ROOT);
    const r1 = parseCodexChunk(e1, header.ctx, ROOT);
    assert.deepEqual(
      [r1.rows[0].counted, r1.rows[0].cache_read, r1.rows[0].cache_read_reported],
      [40, 60, 1],
    );
    assert.equal(r1.ctx.cached_total, 60);

    const r2 = parseCodexChunk(e2, r1.ctx, ROOT);
    assert.equal(r2.rows.length, 1);
    assert.deepEqual(
      [r2.rows[0].counted, r2.rows[0].cache_read, r2.rows[0].cache_read_daily, r2.rows[0].cache_read_reported],
      [10, 10, 0, 0],
    );
    assert.equal(r2.ctx.cached_total, 0);

    const r3 = parseCodexChunk(e3NextDay, r2.ctx, ROOT);
    assert.equal(r3.rows.length, 1);
    assert.deepEqual(
      [r3.rows[0].counted, r3.rows[0].cache_read, r3.rows[0].cache_read_reported],
      [0, 15, 1],
    );
    assert.equal(r3.ctx.cached_total, 15);

    const sameDay = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2 + e3SameDay,
      "2026-12-15",
      "2026-12-16",
      "2026-12-16T12:00:00Z",
    );
    assert.deepEqual(sameDay.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.deepEqual(sameDay.daily.get("2026-12-16").codex, { counted: 10, cached: 15 });
    assert.equal(sameDay.series["2026-12-15"].tokens.codex, 40);
    assert.equal(sameDay.series["2026-12-15"].cached.codex, 60);
    assert.equal(sameDay.series["2026-12-16"].tokens.codex, 10);
    assert.equal(sameDay.series["2026-12-16"].cached.codex, 15);

    const acrossDays = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2 + e3NextDay,
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(acrossDays.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.deepEqual(acrossDays.daily.get("2026-12-16").codex, { counted: 10, cached: null });
    assert.deepEqual(acrossDays.daily.get("2026-12-17").codex, { counted: 0, cached: 15 });
    assert.equal(acrossDays.series["2026-12-15"].tokens.codex, 40);
    assert.equal(acrossDays.series["2026-12-15"].cached.codex, 60);
    assert.equal(acrossDays.series["2026-12-16"].tokens.codex, 10);
    assert.equal(acrossDays.series["2026-12-16"].cached.codex, null);
    assert.equal(acrossDays.series["2026-12-17"].tokens.codex, 0);
    assert.equal(acrossDays.series["2026-12-17"].cached.codex, 15);
  });

  test("non-cached reset reporting explicit zero stays reported 0 when last_token_usage omits cached_input_tokens", async () => {
    // Hand derivation (output 0; input 100/20/30, cached 60/0/15, reset last omits cached):
    //   1) 2026-12-15: total (100, 60, 0) - before (0, 0, 0) = delta (100, 60, 0):
    //      fresh:  max(0, 100 - 60) + 0 = 40; state.total = (100, 60, 0).
    //      cached: 60 - 0 = 60, reported = true, baseline = 60.
    //   2) 2026-12-16 (reset): total (20, 0, 0) - before (100, 60, 0) = (-80, -60, 0),
    //      last (20, omitted, 0):
    //      fresh:  falling total uses last (20, 0, 0) -> max(0, 20 - 0) + 0 = 20;
    //              state.total = (20, 0, 0).
    //      cached: cumulative 0 is explicitly reported -> delta 0, reported = true
    //              (cache_read_reported = 1 -> dailyUsage cached 0, not null), baseline = 0.
    //   3) 2026-12-17: total (30, 15, 0) - before (20, 0, 0) = delta (10, 15, 0):
    //      fresh:  max(0, 10 - 15) + 0 = 0; state.total = (30, 15, 0).
    //      cached: 15 - 0 = 15, reported = true, baseline = 15.
    const e1 = codexEvent("2026-12-15T10:00:00Z", {
      input_tokens: 100,
      cached_input_tokens: 60,
      output_tokens: 0,
    });
    const e2 = codexEvent(
      "2026-12-16T10:00:00Z",
      { input_tokens: 20, cached_input_tokens: 0, output_tokens: 0 },
      { input_tokens: 20, output_tokens: 0 },
    );
    const e3 = codexEvent("2026-12-17T10:00:00Z", {
      input_tokens: 30,
      cached_input_tokens: 15,
      output_tokens: 0,
    });

    const header = parseCodexChunk(meta(ROOT) + turn("gpt-5.2-codex"), {}, ROOT);
    const r1 = parseCodexChunk(e1, header.ctx, ROOT);
    const r2 = parseCodexChunk(e2, r1.ctx, ROOT);
    const r3 = parseCodexChunk(e3, r2.ctx, ROOT);
    assert.deepEqual(
      [r2.rows[0].counted, r2.rows[0].cache_read, r2.rows[0].cache_read_reported],
      [20, 0, 1],
    );
    assert.equal(r2.ctx.cached_total, 0);
    assert.deepEqual(
      [r3.rows[0].counted, r3.rows[0].cache_read, r3.rows[0].cache_read_reported],
      [0, 15, 1],
    );
    assert.equal(r3.ctx.cached_total, 15);

    const out = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2 + e3,
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(out.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.deepEqual(out.daily.get("2026-12-16").codex, { counted: 20, cached: 0 });
    assert.deepEqual(out.daily.get("2026-12-17").codex, { counted: 0, cached: 15 });
    assert.equal(out.series["2026-12-15"].tokens.codex, 40);
    assert.equal(out.series["2026-12-15"].cached.codex, 60);
    assert.equal(out.series["2026-12-16"].tokens.codex, 20);
    assert.equal(out.series["2026-12-16"].cached.codex, 0);
    assert.equal(out.series["2026-12-17"].tokens.codex, 0);
    assert.equal(out.series["2026-12-17"].cached.codex, 15);
  });

  test("same-day zero-delta record reporting explicit cached 0 marks the day reported without changing fresh counts or messages", async () => {
    // Hand derivation (no last_token_usage, output 0; input 110 then 110, cached omitted then 0):
    //   1) 2026-12-15: total (110, omitted, 0) - before (0, 0, 0) = delta (110, 0, 0):
    //      fresh:  max(0, 110 - 0) + 0 = 110; messages = 1; state.total = (110, 0, 0).
    //      cached: omitted -> delta 0, reported = false, baseline = 0.
    //   2) 2026-12-15: total (110, 0, 0) - before (110, 0, 0) = delta (0, 0, 0):
    //      fresh:  all-zero delta -> +0, messages unchanged (1); state.total = (110, 0, 0).
    //      cached: explicit 0 -> delta 0, reported = true (cache_read_reported = 1), baseline = 0.
    //   Develop parity (non-cached fields): 1 row, input 110, output 0, cache_creation 0,
    //   reasoning 0, counted 110, messages 1; dailyUsage { counted: 110, cached: 0 }.
    const e1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 110, output_tokens: 0 });
    const e2 = codexEvent("2026-12-15T11:00:00Z", {
      input_tokens: 110,
      cached_input_tokens: 0,
      output_tokens: 0,
    });

    const combined = parseCodexChunk(meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2, {}, ROOT);
    assert.equal(combined.rows.length, 1);
    assert.deepEqual(combined.rows[0], {
      day: "2026-12-15",
      agent: "codex",
      model: "gpt-5.2-codex",
      worktree: "",
      agent_id: "",
      input: 110,
      output: 0,
      cache_read: 0,
      cache_read_reported: 1,
      cache_read_daily: 0,
      cache_creation: 0,
      reasoning: 0,
      counted: 110,
      messages: 1,
    });
    assert.equal(combined.ctx.cached_total, 0);

    const out = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2,
      "2026-12-15",
      "2026-12-15",
      "2026-12-15T12:00:00Z",
    );
    assert.equal(out.rows.length, 1);
    assert.deepEqual({ ...out.rows[0] }, {
      day: "2026-12-15",
      agent: "codex",
      model: "gpt-5.2-codex",
      worktree: "",
      input: 110,
      output: 0,
      cache_read: 0,
      cache_read_reported: 1,
      cache_creation: 0,
      reasoning: 0,
      counted: 110,
      messages: 1,
    });
    assert.equal(out.byDay.get("2026-12-15").codex, 110);
    assert.deepEqual(out.daily.get("2026-12-15").codex, { counted: 110, cached: 0 });
    assert.equal(out.series["2026-12-15"].tokens.codex, 110);
    assert.equal(out.series["2026-12-15"].cached.codex, 0);

    // Split across two incremental scans: chunk 2 carries only the cache report (messages 0) and
    // merges into the existing row without changing non-cached fields or row count.
    const dir = mkdtempSync(join(tmpdir(), "mcr-cached-zero-split-"));
    try {
      const codex = join(dir, "codex");
      mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
      const file = join(codex, "2026", "12", "15", "rollout-split.jsonl");
      writeFileSync(file, meta(ROOT) + turn("gpt-5.2-codex") + e1);
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT });
      const importer = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir: codex });
      await importer.scan();
      assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 110, cached: null });
      appendFileSync(file, e2);
      await importer.scan();
      assert.equal(store.rows().length, 1);
      assert.equal(store.rows()[0].messages, 1);
      assert.equal(store.rows()[0].counted, 110);
      assert.equal(store.rows()[0].input, 110);
      assert.equal(store.rows()[0].cache_read, 0);
      assert.equal(store.rows()[0].cache_read_reported, 1);
      assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 110, cached: 0 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }

    // Reversed order on day 2 (zero-delta reported 0 before counted omitted record) and
    // same-day model switch (cache-only row under second model) still report cached 0 while
    // keeping store.rows() identical in row identity and non-cached fields to develop.
    const reversedAndIdle =
      meta(ROOT) +
      turn("gpt-5.2-codex") +
      codexEvent("2026-12-15T10:00:00Z", { input_tokens: 110, output_tokens: 0 }) +
      codexEvent("2026-12-16T09:00:00Z", {
        input_tokens: 110,
        cached_input_tokens: 0,
        output_tokens: 0,
      }) +
      codexEvent("2026-12-16T10:00:00Z", { input_tokens: 130, output_tokens: 0 }) +
      codexEvent("2026-12-17T10:00:00Z", {
        input_tokens: 130,
        cached_input_tokens: 0,
        output_tokens: 0,
      });
    const outRev = await importCodex(
      reversedAndIdle,
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.equal(outRev.rows.length, 2);
    assert.equal(outRev.rows[1].day, "2026-12-16");
    assert.equal(outRev.rows[1].counted, 20);
    assert.equal(outRev.rows[1].messages, 1);
    assert.deepEqual(outRev.daily.get("2026-12-16").codex, { counted: 20, cached: 0 });
    // Day 3 had only a zero-delta repeated event (no counted usage): stays a gap day as on develop.
    assert.equal(outRev.daily.get("2026-12-17"), undefined);
    assert.equal(outRev.byDay.get("2026-12-17"), undefined);
    assert.equal(outRev.series["2026-12-17"].gap, true);
    assert.equal(outRev.series["2026-12-17"].tokens.codex, null);
    assert.equal(outRev.series["2026-12-17"].cached.codex, null);

    const modelSwitch =
      meta(ROOT) +
      turn("gpt-5.2-codex") +
      e1 +
      turn("gpt-5.3-codex") +
      e2;
    const outModel = await importCodex(
      modelSwitch,
      "2026-12-15",
      "2026-12-15",
      "2026-12-15T12:00:00Z",
    );
    assert.equal(outModel.rows.length, 1);
    assert.equal(outModel.rows[0].model, "gpt-5.2-codex");
    assert.equal(outModel.rows[0].messages, 1);
    assert.equal(outModel.rows[0].counted, 110);
    assert.deepEqual(outModel.daily.get("2026-12-15").codex, { counted: 110, cached: 0 });
  });

  test("same-day falling input total without last_token_usage reporting explicit cached 0 marks day reported and moves baseline", async () => {
    // Hand derivation (no last_token_usage, output 0; input 110 then 20, cached omitted then 0):
    //   1) 2026-12-15: total (110, omitted, 0) - before (0, 0, 0) = delta (110, 0, 0):
    //      fresh:  max(0, 110 - 0) + 0 = 110; messages = 1; state.total = (110, 0, 0).
    //      cached: omitted -> delta 0, reported = false, baseline = 0.
    //   2) 2026-12-15: total (20, 0, 0) - before (110, 0, 0) = (-90, 0, 0) -> nonCachedReset = true,
    //      fallback last {} -> delta (0, 0, 0):
    //      fresh:  all-zero delta -> +0, messages unchanged (1); state.total = (20, 0, 0).
    //      cached: explicit 0 on reset without last_token_usage -> delta 0, reported = true
    //              (cache_read_reported = 1), baseline = 0.
    //   Develop parity (non-cached fields): 1 row, input 110, output 0, cache_creation 0,
    //   reasoning 0, counted 110, messages 1; dailyUsage { counted: 110, cached: 0 }.
    const e1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 110, output_tokens: 0 });
    const e2 = codexEvent("2026-12-15T11:00:00Z", {
      input_tokens: 20,
      cached_input_tokens: 0,
      output_tokens: 0,
    });

    const combined = parseCodexChunk(meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2, {}, ROOT);
    assert.equal(combined.rows.length, 1);
    assert.deepEqual(combined.rows[0], {
      day: "2026-12-15",
      agent: "codex",
      model: "gpt-5.2-codex",
      worktree: "",
      agent_id: "",
      input: 110,
      output: 0,
      cache_read: 0,
      cache_read_reported: 1,
      cache_read_daily: 0,
      cache_creation: 0,
      reasoning: 0,
      counted: 110,
      messages: 1,
    });
    assert.equal(combined.ctx.cached_total, 0);

    const out = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2,
      "2026-12-15",
      "2026-12-15",
      "2026-12-15T12:00:00Z",
    );
    assert.equal(out.rows.length, 1);
    assert.deepEqual({ ...out.rows[0] }, {
      day: "2026-12-15",
      agent: "codex",
      model: "gpt-5.2-codex",
      worktree: "",
      input: 110,
      output: 0,
      cache_read: 0,
      cache_read_reported: 1,
      cache_creation: 0,
      reasoning: 0,
      counted: 110,
      messages: 1,
    });
    assert.equal(out.byDay.get("2026-12-15").codex, 110);
    assert.deepEqual(out.daily.get("2026-12-15").codex, { counted: 110, cached: 0 });
    assert.equal(out.series["2026-12-15"].tokens.codex, 110);
    assert.equal(out.series["2026-12-15"].cached.codex, 0);

    // Baseline check: a positive baseline (60) followed by a falling total reporting 0 without
    // last_token_usage moves baseline to 0 so the next record (cached 15) counts 15 in full.
    //   1) 2026-12-15: (110, 60, 0) -> fresh 50, cached 60, baseline 60, messages 1.
    //   2) 2026-12-15: (20, 0, 0), no last -> delta (0, 0, 0) -> fresh +0, messages 1, baseline 0.
    //   3) 2026-12-16: (30, 15, 0) - (20, 0, 0) = (10, 15, 0) -> fresh max(0, 10 - 15) = 0,
    //      messages 1, cached 15 - 0 = 15, baseline 15.
    const baselineReset =
      meta(ROOT) +
      turn("gpt-5.2-codex") +
      codexEvent("2026-12-15T10:00:00Z", {
        input_tokens: 110,
        cached_input_tokens: 60,
        output_tokens: 0,
      }) +
      e2 +
      codexEvent("2026-12-16T10:00:00Z", {
        input_tokens: 30,
        cached_input_tokens: 15,
        output_tokens: 0,
      });
    const outReset = await importCodex(
      baselineReset,
      "2026-12-15",
      "2026-12-16",
      "2026-12-16T12:00:00Z",
    );
    assert.equal(outReset.rows.length, 2);
    assert.equal(outReset.rows[0].messages, 1);
    assert.equal(outReset.rows[1].messages, 1);
    assert.deepEqual(outReset.daily.get("2026-12-15").codex, { counted: 50, cached: 60 });
    assert.deepEqual(outReset.daily.get("2026-12-16").codex, { counted: 0, cached: 15 });
  });

  test("zero fresh deltas with a reported cached increase counts the reported delta without negative fresh counts", async () => {
    // Rule: cumulative cached delta is reportedTotal - beforeCached = 50 - 40 = 10 (never negative,
    // baseline moves to 50) and fresh counted clamps max(0, 0 - 10) = 0. Because delta.cache_read
    // is 10 (!== 0), develop also emits this record (messages = 2), so every field matches develop.
    // Hand derivation (no last_token_usage, output 0; input 110 then 110, cached 40 then 50):
    //   1) 2026-12-15: total (110, 40, 0) - before (0, 0, 0) = delta (110, 40, 0):
    //      fresh:  max(0, 110 - 40) + 0 = 70; messages = 1; state.total = (110, 40, 0).
    //      cached: 40 - 0 = 40, reported = true, baseline = 40.
    //   2) 2026-12-15: total (110, 50, 0) - before (110, 40, 0) = delta (0, 10, 0):
    //      fresh:  max(0, 0 - 10) + 0 = 0; messages = 2; state.total = (110, 50, 0).
    //      cached: 50 - 40 = 10, reported = true, baseline = 50.
    //   Develop parity: 1 row, input 110, output 0, cache_read 50, cache_read_reported 2,
    //   cache_creation 0, reasoning 0, counted 70, messages 2; dailyUsage { counted: 70, cached: 50 }.
    const e1 = codexEvent("2026-12-15T10:00:00Z", {
      input_tokens: 110,
      cached_input_tokens: 40,
      output_tokens: 0,
    });
    const e2 = codexEvent("2026-12-15T11:00:00Z", {
      input_tokens: 110,
      cached_input_tokens: 50,
      output_tokens: 0,
    });

    const combined = parseCodexChunk(meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2, {}, ROOT);
    assert.equal(combined.rows.length, 1);
    assert.deepEqual(combined.rows[0], {
      day: "2026-12-15",
      agent: "codex",
      model: "gpt-5.2-codex",
      worktree: "",
      agent_id: "",
      input: 110,
      output: 0,
      cache_read: 50,
      cache_read_reported: 2,
      cache_read_daily: 50,
      cache_creation: 0,
      reasoning: 0,
      counted: 70,
      messages: 2,
    });
    assert.equal(combined.ctx.cached_total, 50);

    const out = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2,
      "2026-12-15",
      "2026-12-15",
      "2026-12-15T12:00:00Z",
    );
    assert.equal(out.rows.length, 1);
    assert.deepEqual({ ...out.rows[0] }, {
      day: "2026-12-15",
      agent: "codex",
      model: "gpt-5.2-codex",
      worktree: "",
      input: 110,
      output: 0,
      cache_read: 50,
      cache_read_reported: 2,
      cache_creation: 0,
      reasoning: 0,
      counted: 70,
      messages: 2,
    });
    assert.equal(out.byDay.get("2026-12-15").codex, 70);
    assert.deepEqual(out.daily.get("2026-12-15").codex, { counted: 70, cached: 50 });
    assert.equal(out.series["2026-12-15"].tokens.codex, 70);
    assert.equal(out.series["2026-12-15"].cached.codex, 50);
  });

  test("zero-delta record with an omitted cached counter contributes nothing and keeps reported state and baseline unchanged", async () => {
    // Subcase 1 (unreported day, baseline 0; input 110 then 110, cached omitted then omitted):
    //   1) 2026-12-15: (110, omitted, 0) -> fresh 110, messages 1, cached unreported, baseline 0.
    //   2) 2026-12-15: (110, omitted, 0) -> delta (0, 0, 0), omitted -> skipped (0 rows in chunk 2);
    //      day stays unreported (cached null), baseline stays 0.
    //   Develop parity: 1 row, input 110, output 0, cache_creation 0, reasoning 0, counted 110, messages 1.
    const e1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 110, output_tokens: 0 });
    const e2 = codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 0 });

    const header = parseCodexChunk(meta(ROOT) + turn("gpt-5.2-codex"), {}, ROOT);
    const r1 = parseCodexChunk(e1, header.ctx, ROOT);
    const r2 = parseCodexChunk(e2, r1.ctx, ROOT);
    assert.equal(r2.rows.length, 0);
    assert.equal(r2.ctx.cached_total, 0);

    const out1 = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + e1 + e2,
      "2026-12-15",
      "2026-12-15",
      "2026-12-15T12:00:00Z",
    );
    assert.equal(out1.rows.length, 1);
    assert.deepEqual({ ...out1.rows[0] }, {
      day: "2026-12-15",
      agent: "codex",
      model: "gpt-5.2-codex",
      worktree: "",
      input: 110,
      output: 0,
      cache_read: 0,
      cache_read_reported: 0,
      cache_creation: 0,
      reasoning: 0,
      counted: 110,
      messages: 1,
    });
    assert.equal(out1.byDay.get("2026-12-15").codex, 110);
    assert.deepEqual(out1.daily.get("2026-12-15").codex, { counted: 110, cached: null });
    assert.equal(out1.series["2026-12-15"].tokens.codex, 110);
    assert.equal(out1.series["2026-12-15"].cached.codex, null);

    // Subcase 2 (reported day, positive baseline 40; input 110/110/130, cached 40/omitted/55):
    //   1) 2026-12-15: (110, 40, 0) -> fresh 70, messages 1, cached 40, baseline 40.
    //   2) 2026-12-15: (110, omitted, 0), no last -> (0, -40, 0) falls back to {} -> delta (0, 0, 0),
    //      skipped (0 rows in chunk 2); day stays reported (cached 40, messages 1), baseline stays 40.
    //   3) 2026-12-16: (130, 55, 0) - (110, 0, 0) = (20, 55, 0) -> fresh max(0, 20 - 55) = 0,
    //      messages 1, cached 55 - 40 = 15 (proving baseline stayed 40), baseline 55.
    const p1 = codexEvent("2026-12-15T10:00:00Z", {
      input_tokens: 110,
      cached_input_tokens: 40,
      output_tokens: 0,
    });
    const p2 = codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 0 });
    const p3 = codexEvent("2026-12-16T10:00:00Z", {
      input_tokens: 130,
      cached_input_tokens: 55,
      output_tokens: 0,
    });

    const pr1 = parseCodexChunk(p1, header.ctx, ROOT);
    const pr2 = parseCodexChunk(p2, pr1.ctx, ROOT);
    assert.equal(pr2.rows.length, 0);
    assert.equal(pr2.ctx.cached_total, 40);

    const out2 = await importCodex(
      meta(ROOT) + turn("gpt-5.2-codex") + p1 + p2 + p3,
      "2026-12-15",
      "2026-12-16",
      "2026-12-16T12:00:00Z",
    );
    assert.equal(out2.rows.length, 2);
    assert.deepEqual({ ...out2.rows[0] }, {
      day: "2026-12-15",
      agent: "codex",
      model: "gpt-5.2-codex",
      worktree: "",
      input: 110,
      output: 0,
      cache_read: 40,
      cache_read_reported: 1,
      cache_creation: 0,
      reasoning: 0,
      counted: 70,
      messages: 1,
    });
    assert.deepEqual({ ...out2.rows[1] }, {
      day: "2026-12-16",
      agent: "codex",
      model: "gpt-5.2-codex",
      worktree: "",
      input: 20,
      output: 0,
      cache_read: 55,
      cache_read_reported: 1,
      cache_creation: 0,
      reasoning: 0,
      counted: 0,
      messages: 1,
    });
    assert.equal(out2.byDay.get("2026-12-15").codex, 70);
    assert.equal(out2.byDay.get("2026-12-16").codex, 0);
    assert.deepEqual(out2.daily.get("2026-12-15").codex, { counted: 70, cached: 40 });
    assert.deepEqual(out2.daily.get("2026-12-16").codex, { counted: 0, cached: 15 });
    assert.equal(out2.series["2026-12-15"].tokens.codex, 70);
    assert.equal(out2.series["2026-12-15"].cached.codex, 40);
    assert.equal(out2.series["2026-12-16"].tokens.codex, 0);
    assert.equal(out2.series["2026-12-16"].cached.codex, 15);
  });

  // Synthetic integer-per-token table (divided by 1e6 in priceOf -> exact integer USD: input $2, output $10, cache_read $1).
  const costTable = {
    version: "t",
    currency: "USD",
    unit: "per million tokens",
    note: "n",
    models: {
      "gpt-5.2-codex": { input: 2e6, output: 10e6, cache_write: 0, cache_read: 1e6 },
      "gpt-unpriced": { input: null, output: null, cache_write: null, cache_read: null },
    },
  };

  const codexCost = (out) =>
    buildCost({
      days: out.days,
      logRows: [],
      sourceRows: out.rows,
      codexFromSources: true,
      table: costTable,
    });

  test("reviewer sequence (input 100/110/210, cached 60/omitted/70) matches develop buildCost and shows cached 60 then 10", async () => {
    // Hand derivation under the develop rule (no last_token_usage, output 0, worktree 2311):
    //   1) (100, 60, 0) - (0, 0, 0) = delta (100, 60, 0) -> counted 40; cached_daily 60, baseline 60.
    //   2) (110, omitted, 0) - (100, 60, 0) = (10, -60, 0) -> fallback {} -> delta (0, 0, 0), skipped;
    //      state.total = (110, 0, 0), baseline stays 60.
    //   3) (210, 70, 0) - (110, 0, 0) = delta (100, 70, 0) -> counted 30; cached_daily 70 - 60 = 10, baseline 70.
    // One-day develop stored row: input 200, cache_read 130, counted 70, messages 2.
    //   buildCost normalize: fresh input = 200 - 130 = 70, cache_read = 130 -> usd = 70*2 + 130*1 = 270;
    //   issues.rows[0] = { issue: 2311, tokens: 70, usd: 270, unpriced: 0, agents: { codex: 70 } }.
    // Daily cached figure: 60 (after record 1) then +10 (record 3) -> 70 on one day, or 60 / null / 10 on separate days.
    const wt = `${ROOT}/.cache/worktrees/2311`;
    const e1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 });
    const e2 = codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 0 });
    const e3 = codexEvent("2026-12-15T12:00:00Z", { input_tokens: 210, cached_input_tokens: 70, output_tokens: 0 });

    const header = parseCodexChunk(meta(wt) + turn("gpt-5.2-codex"), {}, ROOT);
    const r1 = parseCodexChunk(e1, header.ctx, ROOT);
    assert.deepEqual(
      [r1.rows[0].input, r1.rows[0].cache_read, r1.rows[0].cache_read_daily, r1.rows[0].counted],
      [100, 60, 60, 40],
    );
    const r2 = parseCodexChunk(e2, r1.ctx, ROOT);
    assert.equal(r2.rows.length, 0);
    const r3 = parseCodexChunk(e3, r2.ctx, ROOT);
    assert.deepEqual(
      [r3.rows[0].input, r3.rows[0].cache_read, r3.rows[0].cache_read_daily, r3.rows[0].counted],
      [100, 70, 10, 30],
    );

    const sameDay = await importCodex(
      meta(wt) + turn("gpt-5.2-codex") + e1 + e2 + e3,
      "2026-12-15",
      "2026-12-15",
      "2026-12-15T12:00:00Z",
    );
    assert.equal(sameDay.rows.length, 1);
    assert.deepEqual(
      [sameDay.rows[0].input, sameDay.rows[0].cache_read, sameDay.rows[0].counted, sameDay.rows[0].messages],
      [200, 130, 70, 2],
    );
    assert.deepEqual(sameDay.daily.get("2026-12-15").codex, { counted: 70, cached: 70 });
    const costSame = codexCost(sameDay);
    assert.equal(costSame.log[0].usd.codex, 270);
    assert.equal(costSame.log[0].unpriced.codex, 0);
    assert.deepEqual(costSame.issues.rows, [
      { issue: 2311, tokens: 70, usd: 270, unpriced: 0, price_unknown: false, agents: { codex: 70 } },
    ]);
    assert.deepEqual(costSame.issues.unassigned, { tokens: 0, usd: 0, unpriced: 0, price_unknown: false });
    assert.equal(costSame.issues.total, 1);

    // Same sequence across three days: day 1 cached 60 (usd 40*2 + 60 = 140), day 2 gap, day 3 cached 10 (usd 30*2 + 70 = 130).
    const sepDays = await importCodex(
      meta(wt) +
        turn("gpt-5.2-codex") +
        codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 }) +
        codexEvent("2026-12-16T10:00:00Z", { input_tokens: 110, output_tokens: 0 }) +
        codexEvent("2026-12-17T10:00:00Z", { input_tokens: 210, cached_input_tokens: 70, output_tokens: 0 }),
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(sepDays.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.equal(sepDays.daily.get("2026-12-16"), undefined);
    assert.deepEqual(sepDays.daily.get("2026-12-17").codex, { counted: 30, cached: 10 });
    const costSep = codexCost(sepDays);
    assert.deepEqual(costSep.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-15", 140, 0],
      ["2026-12-16", 0, 0],
      ["2026-12-17", 130, 0],
    ]);
    assert.deepEqual(costSep.issues.rows, [
      { issue: 2311, tokens: 70, usd: 270, unpriced: 0, price_unknown: false, agents: { codex: 70 } },
    ]);
    assert.deepEqual(costSep.issues.unassigned, { tokens: 0, usd: 0, unpriced: 0, price_unknown: false });

    // Unpriced model on the reviewer sequence: usd null, unpriced stays 70 (not 130), daily cached 70.
    const unpriced = await importCodex(
      meta(wt) + turn("gpt-unpriced") + e1 + e2 + e3,
      "2026-12-15",
      "2026-12-15",
      "2026-12-15T12:00:00Z",
    );
    assert.deepEqual(unpriced.daily.get("2026-12-15").codex, { counted: 70, cached: 70 });
    const costUnpriced = codexCost(unpriced);
    assert.equal(costUnpriced.log[0].usd.codex, null);
    assert.equal(costUnpriced.log[0].unpriced.codex, 70);
    assert.deepEqual(costUnpriced.issues.rows, [
      { issue: 2311, tokens: 70, usd: 0, unpriced: 70, price_unknown: true, agents: { codex: 70 } },
    ]);
  });

  test("buildCost matches develop across omission, falling totals, resets, explicit zero, repeated records and separate days", async () => {
    const wt = `${ROOT}/.cache/worktrees/2311`;

    // 1. Omission across separate days with last_token_usage (input 100/110/120, cached 60/omitted/70):
    //    Day 1: delta (100, 60, 0) -> fresh 40, usd 40*2 + 60 = 140; cached 60.
    //    Day 2: fallback last (10, 0, 0) -> fresh 10, usd 10*2 = 20; cached null.
    //    Day 3: delta (10, 70, 0) -> develop normalize: fresh max(0, 10 - 70) = 0, cache_read 70 -> usd 70; cached 10.
    //    Issue 2311: tokens 50, usd 230.
    const omissionOut = await importCodex(
      meta(wt) +
        turn("gpt-5.2-codex") +
        codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 }) +
        codexEvent(
          "2026-12-16T10:00:00Z",
          { input_tokens: 110, output_tokens: 0 },
          { input_tokens: 10, output_tokens: 0 },
        ) +
        codexEvent("2026-12-17T10:00:00Z", { input_tokens: 120, cached_input_tokens: 70, output_tokens: 0 }),
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(omissionOut.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.deepEqual(omissionOut.daily.get("2026-12-16").codex, { counted: 10, cached: null });
    assert.deepEqual(omissionOut.daily.get("2026-12-17").codex, { counted: 0, cached: 10 });
    const omissionCost = codexCost(omissionOut);
    assert.deepEqual(omissionCost.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-15", 140, 0],
      ["2026-12-16", 20, 0],
      ["2026-12-17", 70, 0],
    ]);
    assert.deepEqual(omissionCost.issues.rows, [
      { issue: 2311, tokens: 50, usd: 230, unpriced: 0, price_unknown: false, agents: { codex: 50 } },
    ]);

    // 2. Falling non-cached total (reset WITH cached counter):
    //    Day 1: (100, 60, 10) + skipped (110, omitted, 12) -> row (100, 60, 10) -> fresh 40+10=50, usd 80+100+60=240; cached 60.
    //    Day 2: reset (25, 15, 4) + delta (35, 20, 5) -> row (60, 35, 9) -> fresh 25+9=34, usd 50+90+35=175; cached 35.
    //    Issue 2311: tokens 84, usd 415.
    const resetWithCacheOut = await importCodex(
      meta(wt) +
        turn("gpt-5.2-codex") +
        codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 10 }) +
        codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 12 }) +
        codexEvent(
          "2026-12-16T10:00:00Z",
          { input_tokens: 25, cached_input_tokens: 15, output_tokens: 4 },
          { input_tokens: 25, cached_input_tokens: 15, output_tokens: 4 },
        ) +
        codexEvent("2026-12-16T11:00:00Z", { input_tokens: 60, cached_input_tokens: 35, output_tokens: 9 }),
      "2026-12-15",
      "2026-12-16",
      "2026-12-16T12:00:00Z",
    );
    assert.deepEqual(resetWithCacheOut.daily.get("2026-12-15").codex, { counted: 50, cached: 60 });
    assert.deepEqual(resetWithCacheOut.daily.get("2026-12-16").codex, { counted: 34, cached: 35 });
    const resetWithCacheCost = codexCost(resetWithCacheOut);
    assert.deepEqual(resetWithCacheCost.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-15", 240, 0],
      ["2026-12-16", 175, 0],
    ]);
    assert.deepEqual(resetWithCacheCost.issues.rows, [
      { issue: 2311, tokens: 84, usd: 415, unpriced: 0, price_unknown: false, agents: { codex: 84 } },
    ]);

    // 3. Reset WITHOUT cumulative cached counter where last_token_usage carries cached 10:
    //    Separate days:
    //      Day 1: (100, 60, 0) -> fresh 40, usd 140; cached 60.
    //      Day 2: fallback last (20, 10, 0) -> develop row (20, 10, 0) -> fresh 10, usd 20+10=30; cached null.
    //      Day 3: (30, 15, 0) - (20, 0, 0) = (10, 15, 0) -> fresh 0, usd 15; cached 15.
    //      Issue 2311: tokens 50, usd 185.
    //    Same day (rec 2 + rec 3 on day 2):
    //      Day 2 develop summed row: input 30, cache_read 25 -> normalize fresh 5, usd 5*2+25=35; daily { counted: 10, cached: 15 }.
    //      Issue 2311: tokens 45, usd 175.
    const rReset1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 });
    const rReset2 = codexEvent(
      "2026-12-16T10:00:00Z",
      { input_tokens: 20, output_tokens: 0 },
      { input_tokens: 20, cached_input_tokens: 10, output_tokens: 0 },
    );
    const resetNoCacheSep = await importCodex(
      meta(wt) +
        turn("gpt-5.2-codex") +
        rReset1 +
        rReset2 +
        codexEvent("2026-12-17T10:00:00Z", { input_tokens: 30, cached_input_tokens: 15, output_tokens: 0 }),
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(resetNoCacheSep.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.deepEqual(resetNoCacheSep.daily.get("2026-12-16").codex, { counted: 10, cached: null });
    assert.deepEqual(resetNoCacheSep.daily.get("2026-12-17").codex, { counted: 0, cached: 15 });
    const resetNoCacheSepCost = codexCost(resetNoCacheSep);
    assert.deepEqual(resetNoCacheSepCost.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-15", 140, 0],
      ["2026-12-16", 30, 0],
      ["2026-12-17", 15, 0],
    ]);
    assert.deepEqual(resetNoCacheSepCost.issues.rows, [
      { issue: 2311, tokens: 50, usd: 185, unpriced: 0, price_unknown: false, agents: { codex: 50 } },
    ]);

    const resetNoCacheSame = await importCodex(
      meta(wt) +
        turn("gpt-5.2-codex") +
        rReset1 +
        rReset2 +
        codexEvent("2026-12-16T11:00:00Z", { input_tokens: 30, cached_input_tokens: 15, output_tokens: 0 }),
      "2026-12-15",
      "2026-12-16",
      "2026-12-16T12:00:00Z",
    );
    assert.deepEqual(resetNoCacheSame.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.deepEqual(resetNoCacheSame.daily.get("2026-12-16").codex, { counted: 10, cached: 15 });
    const resetNoCacheSameCost = codexCost(resetNoCacheSame);
    assert.deepEqual(resetNoCacheSameCost.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-15", 140, 0],
      ["2026-12-16", 35, 0],
    ]);
    assert.deepEqual(resetNoCacheSameCost.issues.rows, [
      { issue: 2311, tokens: 45, usd: 175, unpriced: 0, price_unknown: false, agents: { codex: 45 } },
    ]);

    // 4. Falling cached total below preserved baseline while non-cached totals keep rising:
    //    Day 1: (100, 60, 10) + skipped (110, omitted, 12) -> fresh 50, usd 240; cached 60.
    //    Day 2: (150, 20, 20)-(110, 0, 12)=(40, 20, 8) + (180, 35, 25)-(150, 20, 20)=(30, 15, 5)
    //      -> develop row (70, 35, 13) -> fresh 35+13=48, usd 70+130+35=235; daily cached 15+15=30.
    //    Issue 2311: tokens 98, usd 475.
    const cacheDropOut = await importCodex(
      meta(wt) +
        turn("gpt-5.2-codex") +
        codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 10 }) +
        codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 12 }) +
        codexEvent(
          "2026-12-16T10:00:00Z",
          { input_tokens: 150, cached_input_tokens: 20, output_tokens: 20 },
          { input_tokens: 40, cached_input_tokens: 15, output_tokens: 8 },
        ) +
        codexEvent("2026-12-16T11:00:00Z", { input_tokens: 180, cached_input_tokens: 35, output_tokens: 25 }),
      "2026-12-15",
      "2026-12-16",
      "2026-12-16T12:00:00Z",
    );
    assert.deepEqual(cacheDropOut.daily.get("2026-12-15").codex, { counted: 50, cached: 60 });
    assert.deepEqual(cacheDropOut.daily.get("2026-12-16").codex, { counted: 48, cached: 30 });
    const cacheDropCost = codexCost(cacheDropOut);
    assert.deepEqual(cacheDropCost.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-15", 240, 0],
      ["2026-12-16", 235, 0],
    ]);
    assert.deepEqual(cacheDropCost.issues.rows, [
      { issue: 2311, tokens: 98, usd: 475, unpriced: 0, price_unknown: false, agents: { codex: 98 } },
    ]);

    // 5. Explicit zero after omission (separate days) and non-cached reset reporting explicit zero:
    //    5a) (100, 60, 0), (110, omitted, 0), (120, 0, 0):
    //        Day 1: fresh 40, usd 140, cached 60; Day 2: gap, usd 0; Day 3: fresh 10, usd 20, cached 0.
    //        Issue 2311: tokens 50, usd 160.
    //    5b) (100, 60, 0), reset (20, 0, 0) last (20, omitted, 0), (30, 15, 0):
    //        Day 1: fresh 40, usd 140, cached 60; Day 2: fresh 20, usd 40, cached 0; Day 3: fresh 0, usd 15, cached 15.
    //        Issue 2311: tokens 60, usd 195.
    const explicitZeroSep = await importCodex(
      meta(wt) +
        turn("gpt-5.2-codex") +
        codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 }) +
        codexEvent("2026-12-16T10:00:00Z", { input_tokens: 110, output_tokens: 0 }) +
        codexEvent("2026-12-17T10:00:00Z", { input_tokens: 120, cached_input_tokens: 0, output_tokens: 0 }),
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(explicitZeroSep.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.equal(explicitZeroSep.daily.get("2026-12-16"), undefined);
    assert.deepEqual(explicitZeroSep.daily.get("2026-12-17").codex, { counted: 10, cached: 0 });
    const explicitZeroSepCost = codexCost(explicitZeroSep);
    assert.deepEqual(explicitZeroSepCost.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-15", 140, 0],
      ["2026-12-16", 0, 0],
      ["2026-12-17", 20, 0],
    ]);
    assert.deepEqual(explicitZeroSepCost.issues.rows, [
      { issue: 2311, tokens: 50, usd: 160, unpriced: 0, price_unknown: false, agents: { codex: 50 } },
    ]);

    const explicitZeroReset = await importCodex(
      meta(wt) +
        turn("gpt-5.2-codex") +
        codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 }) +
        codexEvent(
          "2026-12-16T10:00:00Z",
          { input_tokens: 20, cached_input_tokens: 0, output_tokens: 0 },
          { input_tokens: 20, output_tokens: 0 },
        ) +
        codexEvent("2026-12-17T10:00:00Z", { input_tokens: 30, cached_input_tokens: 15, output_tokens: 0 }),
      "2026-12-15",
      "2026-12-17",
      "2026-12-17T12:00:00Z",
    );
    assert.deepEqual(explicitZeroReset.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.deepEqual(explicitZeroReset.daily.get("2026-12-16").codex, { counted: 20, cached: 0 });
    assert.deepEqual(explicitZeroReset.daily.get("2026-12-17").codex, { counted: 0, cached: 15 });
    const explicitZeroResetCost = codexCost(explicitZeroReset);
    assert.deepEqual(explicitZeroResetCost.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-15", 140, 0],
      ["2026-12-16", 40, 0],
      ["2026-12-17", 15, 0],
    ]);
    assert.deepEqual(explicitZeroResetCost.issues.rows, [
      { issue: 2311, tokens: 60, usd: 195, unpriced: 0, price_unknown: false, agents: { codex: 60 } },
    ]);

    // 6. Repeated records on main checkout (unassigned bucket) and same-day zero-delta model switch:
    //    6a) Main checkout: Day 1 (110, 40, 0) + exact repeat (110, 40, 0) + omitted repeat (110, omitted, 0)
    //        -> row (110, 40, 0) -> fresh 70, usd 140+40=180, cached 40.
    //        Day 2 (130, 55, 0) - (110, 0, 0) -> develop row (20, 55, 0) -> fresh 0, usd 55, daily cached 15.
    //        Unassigned: tokens 70, usd 235, unpriced 0; issues.rows [].
    //    6b) Model switch on worktree 2311: gpt-5.2-codex (110, omitted, 0) then gpt-unpriced (110, 0, 0)
    //        -> messages-0 row for gpt-unpriced is excluded from rows() -> usd 220, unpriced 0; daily cached 0.
    const repeatedOut = await importCodex(
      meta(ROOT) +
        turn("gpt-5.2-codex") +
        codexEvent("2026-12-15T10:00:00Z", { input_tokens: 110, cached_input_tokens: 40, output_tokens: 0 }) +
        codexEvent("2026-12-15T10:30:00Z", { input_tokens: 110, cached_input_tokens: 40, output_tokens: 0 }) +
        codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 0 }) +
        codexEvent("2026-12-16T10:00:00Z", { input_tokens: 130, cached_input_tokens: 55, output_tokens: 0 }),
      "2026-12-15",
      "2026-12-16",
      "2026-12-16T12:00:00Z",
    );
    assert.deepEqual(repeatedOut.daily.get("2026-12-15").codex, { counted: 70, cached: 40 });
    assert.deepEqual(repeatedOut.daily.get("2026-12-16").codex, { counted: 0, cached: 15 });
    const repeatedCost = codexCost(repeatedOut);
    assert.deepEqual(repeatedCost.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-15", 180, 0],
      ["2026-12-16", 55, 0],
    ]);
    assert.deepEqual(repeatedCost.issues.rows, []);
    assert.equal(repeatedCost.issues.total, 0);
    assert.deepEqual(repeatedCost.issues.unassigned, { tokens: 70, usd: 235, unpriced: 0, price_unknown: false });

    const modelSwitchOut = await importCodex(
      meta(wt) +
        turn("gpt-5.2-codex") +
        codexEvent("2026-12-15T10:00:00Z", { input_tokens: 110, output_tokens: 0 }) +
        turn("gpt-unpriced") +
        codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, cached_input_tokens: 0, output_tokens: 0 }),
      "2026-12-15",
      "2026-12-15",
      "2026-12-15T12:00:00Z",
    );
    assert.deepEqual(modelSwitchOut.daily.get("2026-12-15").codex, { counted: 110, cached: 0 });
    const modelSwitchCost = codexCost(modelSwitchOut);
    assert.equal(modelSwitchCost.log[0].usd.codex, 220);
    assert.equal(modelSwitchCost.log[0].unpriced.codex, 0);
    assert.deepEqual(modelSwitchCost.issues.rows, [
      { issue: 2311, tokens: 110, usd: 220, unpriced: 0, price_unknown: false, agents: { codex: 110 } },
    ]);
  });

  test("migrates a pre-#2311 database without cache_read_daily and keeps stored cost and cached figures", () => {
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys=ON");
    // Pre-#2311 table layout (from #2297): has cache_read_reported, lacks cache_read_daily.
    db.exec(`
      CREATE TABLE token_source_files(path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime_ms INTEGER NOT NULL, offset INTEGER NOT NULL, ctx TEXT NOT NULL);
      CREATE TABLE token_source_daily(
        path TEXT NOT NULL REFERENCES token_source_files(path) ON DELETE CASCADE, day TEXT NOT NULL, agent TEXT NOT NULL,
        model TEXT NOT NULL, worktree TEXT NOT NULL, agent_id TEXT NOT NULL,
        input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_read_reported INTEGER NOT NULL DEFAULT 0,
        cache_creation INTEGER NOT NULL, reasoning INTEGER NOT NULL, counted INTEGER NOT NULL, messages INTEGER NOT NULL,
        PRIMARY KEY(path,day,agent,model,worktree)
      );
      CREATE TABLE token_source_covered(name TEXT PRIMARY KEY, agent_id TEXT);
    `);
    const legacyCtx = {
      session: "s1",
      tree: "2311",
      model: "gpt-5.2-codex",
      total: { input: 100, cache_read: 60, cache_creation: 0, output: 10, reasoning: 0 },
    };
    db.prepare("INSERT INTO token_source_files(path,size,mtime_ms,offset,ctx) VALUES(?,?,?,?,?)")
      .run("codex:old.jsonl", 10, 1, 10, JSON.stringify(legacyCtx));
    const put = db.prepare(
      "INSERT INTO token_source_daily(path,day,agent,model,worktree,agent_id,input,output,cache_read,cache_read_reported,cache_creation,reasoning,counted,messages) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)",
    );
    put.run("codex:old.jsonl", "2026-12-14", "codex", "gpt-5.2-codex", "2311", "", 100, 10, 60, 1, 0, 0, 50, 1);
    put.run("codex:old.jsonl", "2026-12-15", "codex", "gpt-5.2-codex", "2311", "", 20, 0, 0, 1, 0, 0, 20, 1);
    put.run("codex:old.jsonl", "2026-12-16", "codex", "gpt-5.2-codex", "2311", "", 30, 0, 0, 0, 0, 0, 30, 1);
    put.run("codex:old.jsonl", "2026-12-14", "claude", "claude-sonnet-4-5", "", "", 5, 5, 80, 1, 0, 0, 10, 1);

    const store = new TokenSourceStore({ db, hostRoot: ROOT });
    // Re-opening after migration stays idempotent.
    new TokenSourceStore({ db, hostRoot: ROOT });
    const cols = db.prepare("PRAGMA table_info(token_source_daily)").all().map((c) => c.name);
    assert.ok(cols.includes("cache_read_daily"));

    assert.deepEqual(store.dailyUsage().get("2026-12-14").codex, { counted: 50, cached: 60 });
    assert.deepEqual(store.dailyUsage().get("2026-12-14").claude, { counted: 10, cached: 80 });
    assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 20, cached: 0 });
    assert.deepEqual(store.dailyUsage().get("2026-12-16").codex, { counted: 30, cached: null });

    const days = ["2026-12-14", "2026-12-15", "2026-12-16"];
    const costBefore = buildCost({ days, logRows: [], sourceRows: store.rows(), codexFromSources: true, table: costTable });
    assert.deepEqual(costBefore.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-14", 240, 0],
      ["2026-12-15", 40, 0],
      ["2026-12-16", 60, 0],
    ]);
    assert.deepEqual(costBefore.issues.rows, [
      { issue: 2311, tokens: 100, usd: 340, unpriced: 0, price_unknown: false, agents: { codex: 100 } },
    ]);
    assert.deepEqual(costBefore.issues.unassigned, { tokens: 10, usd: 0, unpriced: 10, price_unknown: true });

    // Appending after migration: omission (110, omitted, 10) then (210, 70, 10) on 2026-12-14 adds
    // develop (input 100, cache_read 70, counted 30) to rows()/cost and +10 to daily cached (60 -> 70).
    const chunk = parseCodexChunk(
      codexEvent("2026-12-14T11:00:00Z", { input_tokens: 110, output_tokens: 10 }) +
        codexEvent("2026-12-14T12:00:00Z", { input_tokens: 210, cached_input_tokens: 70, output_tokens: 10 }),
      store.file("codex:old.jsonl").ctx,
      ROOT,
    );
    store.apply("codex:old.jsonl", { size: 20, mtime_ms: 2, offset: 20, ctx: chunk.ctx }, chunk.rows);
    assert.deepEqual(store.dailyUsage().get("2026-12-14").codex, { counted: 80, cached: 70 });
    const costAfter = buildCost({ days, logRows: [], sourceRows: store.rows(), codexFromSources: true, table: costTable });
    assert.deepEqual(costAfter.log.map((d) => [d.day, d.usd.codex, d.unpriced.codex]), [
      ["2026-12-14", 370, 0],
      ["2026-12-15", 40, 0],
      ["2026-12-16", 60, 0],
    ]);
    assert.deepEqual(costAfter.issues.rows, [
      { issue: 2311, tokens: 130, usd: 470, unpriced: 0, price_unknown: false, agents: { codex: 130 } },
    ]);
  });

  test("recovers cached_total once from prefix for a pre-#2311 Codex session imported in part before the upgrade", async () => {
    const sumTotals = (rows) =>
      rows.reduce((acc, r) => [acc[0] + r.input, acc[1] + r.counted, acc[2] + r.messages], [0, 0, 0]);

    async function importLegacyThenAppend(initial, appended) {
      const dir = mkdtempSync(join(tmpdir(), "mcr-legacy-recovery-"));
      try {
        const codex = join(dir, "codex");
        mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
        const file = join(codex, "2026", "12", "15", "rollout-legacy.jsonl");
        const key = "codex:2026/12/15/rollout-legacy.jsonl";
        writeFileSync(file, initial);
        const db = new DatabaseSync(":memory:");
        db.exec("PRAGMA foreign_keys=ON");
        const store = new TokenSourceStore({ db, hostRoot: ROOT });
        const importer = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir: codex });
        await importer.scan();
        const legacyCtx = { ...store.file(key).ctx };
        delete legacyCtx.cached_total;
        db.prepare("UPDATE token_source_files SET ctx=? WHERE path=?").run(JSON.stringify(legacyCtx), key);
        const beforeAppendCtx = store.file(key).ctx;
        for (const chunk of appended) {
          appendFileSync(file, chunk);
          await importer.scan();
        }
        const rows = store.rows();
        const daily = store.dailyUsage();
        const ctx = store.file(key).ctx;
        const versionAfter = store.version;
        const unchanged = await importer.scan();
        const versionAfterSecond = store.version;
        const rowsAfterSecond = store.rows();
        const ctxAfterSecond = store.file(key).ctx;
        return {
          beforeAppendCtx,
          rows,
          daily,
          ctx,
          unchanged,
          versionUnchanged: versionAfter === versionAfterSecond,
          rowsAfterSecond,
          ctxAfterSecond,
        };
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    const wt = `${ROOT}/.cache/worktrees/2311`;
    const head = meta(wt) + turn("gpt-5.2-codex");

    // 1) Same day, 60 / omitted / 70 (no last_token_usage, output 0, worktree 2311):
    //    rec 1 (100,60,0): input 100, cache_read 60, cached_daily 60, counted 40, messages 1;
    //    rec 2 (110,omitted,0): delta (10,-60,0) fallback {} -> skipped, legacy ctx total.cache_read = 0;
    //    rec 3 (210,70,0): delta (100,70,0) -> input 100, cache_read 70, cached_daily 70-60 = 10, counted 30, messages 1;
    //    totals: input 200, cache_read 130, daily cached 70, counted 70, messages 2; buildCost usd = 70*2 + 130*1 = 270, issue 2311 tokens 70.
    const s1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 });
    const s2 = codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 0 });
    const s3 = codexEvent("2026-12-15T12:00:00Z", { input_tokens: 210, cached_input_tokens: 70, output_tokens: 0 });
    const same = await importLegacyThenAppend(head + s1 + s2, [s3]);
    assert.equal(same.beforeAppendCtx.total.cache_read, 0);
    assert.equal(Object.hasOwn(same.beforeAppendCtx, "cached_total"), false);
    assert.deepEqual(same.daily.get("2026-12-15").codex, { counted: 70, cached: 70 });
    assert.equal(same.rows.length, 1);
    assert.deepEqual(
      [same.rows[0].input, same.rows[0].cache_read, same.rows[0].counted, same.rows[0].messages],
      [200, 130, 70, 2],
    );
    const sameCost = buildCost({
      days: ["2026-12-15"],
      logRows: [],
      sourceRows: same.rows,
      codexFromSources: true,
      table: costTable,
    });
    assert.equal(sameCost.log[0].usd.codex, 270);
    assert.deepEqual(sameCost.issues.rows, [
      { issue: 2311, tokens: 70, usd: 270, unpriced: 0, price_unknown: false, agents: { codex: 70 } },
    ]);
    // Replay discards its rows: summed [input, counted, messages] matches a single import of the whole file.
    const sameWhole = await importCodex(head + s1 + s2 + s3, "2026-12-15", "2026-12-15", "2026-12-15T12:00:00Z");
    assert.deepEqual(sumTotals(same.rows), sumTotals(sameWhole.rows));
    assert.deepEqual(sumTotals(same.rows), [200, 70, 2]);
    // Second pass with no file change does not replay again and changes nothing; stored ctx has cached_total 70.
    assert.equal(same.unchanged, false);
    assert.equal(same.versionUnchanged, true);
    assert.deepEqual(same.rowsAfterSecond, same.rows);
    assert.equal(Object.hasOwn(same.ctx, "cached_total"), true);
    assert.equal(same.ctx.cached_total, 70);
    assert.deepEqual(same.ctxAfterSecond, same.ctx);

    // 2) Three separate days, 60 / omitted (with last input 10) / 70:
    //    day 1 (100,60,0): input 100, counted 40, cached 60, messages 1;
    //    day 2 (110,omitted,0) last (10,0,0): input 10, counted 10, cached null, messages 1 (legacy ctx total.cache_read = 0);
    //    day 3 (210,70,0): input 100, counted 30, cached 70-60 = 10, messages 1; summed [input, counted, messages] = [210, 80, 3].
    const d1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 });
    const d2 = codexEvent(
      "2026-12-16T10:00:00Z",
      { input_tokens: 110, output_tokens: 0 },
      { input_tokens: 10, output_tokens: 0 },
    );
    const d3 = codexEvent("2026-12-17T10:00:00Z", { input_tokens: 210, cached_input_tokens: 70, output_tokens: 0 });
    const sep = await importLegacyThenAppend(head + d1 + d2, [d3]);
    assert.equal(sep.beforeAppendCtx.total.cache_read, 0);
    assert.equal(Object.hasOwn(sep.beforeAppendCtx, "cached_total"), false);
    assert.deepEqual(sep.daily.get("2026-12-15").codex, { counted: 40, cached: 60 });
    assert.deepEqual(sep.daily.get("2026-12-16").codex, { counted: 10, cached: null });
    assert.deepEqual(sep.daily.get("2026-12-17").codex, { counted: 30, cached: 10 });
    const sepWhole = await importCodex(head + d1 + d2 + d3, "2026-12-15", "2026-12-17", "2026-12-17T12:00:00Z");
    assert.deepEqual(sumTotals(sep.rows), sumTotals(sepWhole.rows));
    assert.deepEqual(sumTotals(sep.rows), [210, 80, 3]);
    assert.equal(sep.ctx.cached_total, 70);
    assert.equal(sep.unchanged, false);
    assert.equal(sep.versionUnchanged, true);

    // 3) Control (60 / 65 / 70 on same day): last record before upgrade reported cached 65;
    //    rec 1 (100,60,0): input 100, counted 40, cached 60; rec 2 (150,65,0): input 50, counted 45, cached 5;
    //    rec 3 (210,70,0): input 60, counted 55, cached 5 -> totals: input 210, counted 140, cached 70, messages 3 (first two not doubled).
    const c1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 });
    const c2 = codexEvent("2026-12-15T11:00:00Z", { input_tokens: 150, cached_input_tokens: 65, output_tokens: 0 });
    const c3 = codexEvent("2026-12-15T12:00:00Z", { input_tokens: 210, cached_input_tokens: 70, output_tokens: 0 });
    const ctrl = await importLegacyThenAppend(head + c1 + c2, [c3]);
    assert.equal(ctrl.beforeAppendCtx.total.cache_read, 65);
    assert.equal(Object.hasOwn(ctrl.beforeAppendCtx, "cached_total"), false);
    assert.deepEqual(ctrl.daily.get("2026-12-15").codex, { counted: 140, cached: 70 });
    assert.deepEqual(sumTotals(ctrl.rows), [210, 140, 3]);
    const ctrlWhole = await importCodex(head + c1 + c2 + c3, "2026-12-15", "2026-12-15", "2026-12-15T12:00:00Z");
    assert.deepEqual(sumTotals(ctrl.rows), sumTotals(ctrlWhole.rows));
    assert.equal(ctrl.ctx.cached_total, 70);
    assert.equal(ctrl.unchanged, false);
    assert.equal(ctrl.versionUnchanged, true);

    // 4) Non-token_count chunk after a legacy context still writes cached_total so replay does not repeat:
    //    importer recovers 60 on the non-token line (rows stay [100, 40, 1]); appending rec 3 then yields cached 70 and [200, 70, 2];
    //    direct parseCodexChunk on a legacy ctx without token_count writes cached_total from total.cache_read (60).
    const noopLine = line({ type: "response_item", payload: { text: "noop" } });
    const noToken = await importLegacyThenAppend(head + s1 + s2, [noopLine]);
    assert.equal(Object.hasOwn(noToken.ctx, "cached_total"), true);
    assert.equal(noToken.ctx.cached_total, 60);
    assert.deepEqual(sumTotals(noToken.rows), [100, 40, 1]);
    const noTokenThenS3 = await importLegacyThenAppend(head + s1 + s2, [noopLine, s3]);
    assert.deepEqual(noTokenThenS3.daily.get("2026-12-15").codex, { counted: 70, cached: 70 });
    assert.deepEqual(sumTotals(noTokenThenS3.rows), [200, 70, 2]);
    const directNoToken = parseCodexChunk(
      noopLine,
      {
        session: "s1",
        tree: "2311",
        model: "gpt-5.2-codex",
        total: { input: 100, cache_read: 60, cache_creation: 0, output: 0, reasoning: 0 },
      },
      ROOT,
    );
    assert.deepEqual(directNoToken.rows, []);
    assert.equal(Object.hasOwn(directNoToken.ctx, "cached_total"), true);
    assert.equal(directNoToken.ctx.cached_total, 60);
  });

  test("leaves a legacy Codex file untouched on replay read error (recovering next pass) and applies on short replay", async () => {
    const wt = `${ROOT}/.cache/worktrees/2311`;
    const head = meta(wt) + turn("gpt-5.2-codex");
    const s1 = codexEvent("2026-12-15T10:00:00Z", { input_tokens: 100, cached_input_tokens: 60, output_tokens: 0 });
    const s2 = codexEvent("2026-12-15T11:00:00Z", { input_tokens: 110, output_tokens: 0 });
    const s3 = codexEvent("2026-12-15T12:00:00Z", { input_tokens: 210, cached_input_tokens: 70, output_tokens: 0 });
    const fullSize = Buffer.byteLength(head + s1 + s2 + s3);

    async function withLegacySession(run) {
      const dir = mkdtempSync(join(tmpdir(), "mcr-legacy-replay-fail-"));
      try {
        const codex = join(dir, "codex");
        mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
        const file = join(codex, "2026", "12", "15", "rollout-legacy.jsonl");
        const key = "codex:2026/12/15/rollout-legacy.jsonl";
        writeFileSync(file, head + s1 + s2);
        const db = new DatabaseSync(":memory:");
        db.exec("PRAGMA foreign_keys=ON");
        const store = new TokenSourceStore({ db, hostRoot: ROOT });
        const importer = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir: codex });
        await importer.scan();

        const legacyCtx = { ...store.file(key).ctx };
        delete legacyCtx.cached_total;
        db.prepare("UPDATE token_source_files SET ctx=? WHERE path=?").run(JSON.stringify(legacyCtx), key);

        const readDailyRows = () =>
          db.prepare("SELECT * FROM token_source_daily ORDER BY path,day,agent,model,worktree").all();
        const fileBefore = store.file(key);
        const dailyRowsBefore = readDailyRows();
        const versionBefore = store.version;
        assert.ok(fileBefore.offset > 0);
        assert.equal(fileBefore.ctx.total.cache_read, 0);
        assert.equal(Object.hasOwn(fileBefore.ctx, "cached_total"), false);
        assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 40, cached: 60 });

        appendFileSync(file, s3);
        await run({ store, importer, key, readDailyRows, fileBefore, dailyRowsBefore, versionBefore });
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    }

    function assertApplied(store, key) {
      assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 70, cached: 70 });
      const rows = store.rows();
      assert.equal(rows.length, 1);
      assert.deepEqual(
        [rows[0].input, rows[0].cache_read, rows[0].counted, rows[0].messages],
        [200, 130, 70, 2],
      );
      const cost = buildCost({
        days: ["2026-12-15"],
        logRows: [],
        sourceRows: rows,
        codexFromSources: true,
        table: costTable,
      });
      assert.equal(cost.log[0].usd.codex, 270);
      assert.deepEqual(cost.issues.rows, [
        { issue: 2311, tokens: 70, usd: 270, unpriced: 0, price_unknown: false, agents: { codex: 70 } },
      ]);
      assert.equal(store.file(key).offset, fullSize);
      assert.equal(Object.hasOwn(store.file(key).ctx, "cached_total"), true);
      assert.equal(store.file(key).ctx.cached_total, 70);
    }

    // 1) Thrown read error during the replay only: file stays untouched and recovers on the next pass.
    await withLegacySession(async ({ store, importer, key, readDailyRows, fileBefore, dailyRowsBefore, versionBefore }) => {
      const originalReadNew = importer.readNew;
      let replayIntercepts = 0;
      importer.readNew = (path, offset, size, parser, ctx) => {
        if (offset === 0 && (store.file(key)?.offset ?? 0) > 0) {
          replayIntercepts++;
          throw new Error("EIO: injected replay read error");
        }
        return originalReadNew(path, offset, size, parser, ctx);
      };

      const firstChanged = await importer.scan();
      assert.equal(replayIntercepts, 1);
      assert.equal(firstChanged, false);
      assert.equal(store.version, versionBefore);
      assert.deepEqual(store.file(key), fileBefore);
      assert.equal(Object.hasOwn(store.file(key).ctx, "cached_total"), false);
      assert.deepEqual(readDailyRows(), dailyRowsBefore);
      assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 40, cached: 60 });

      // Second pass without the error: full replay succeeds and appends record 3 cleanly.
      importer.readNew = originalReadNew;
      const secondChanged = await importer.scan();
      assert.equal(secondChanged, true);
      assertApplied(store, key);
    });

    // 2) Short replay (oversized trailing line: every complete line in [0, from.offset) is parsed, replay.offset < from.offset):
    //    replay recovers cached_total 60 (from s1, preserved across omitted s2), real read starts at stored from.offset
    //    and imports s3 (210,70,0) against before (110,0,0) -> delta (input 100, cache_read 70, counted 30, messages 1)
    //    and cached_daily 70-60 = 10 -> totals: cached 70 (60+10), row [input 200, cache_read 130, counted 70, messages 2],
    //    buildCost usd 70*2 + 130*1 = 270 and issue 2311 tokens 70, stored offset = end of file (fullSize), ctx.cached_total = 70.
    await withLegacySession(async ({ store, importer, key, fileBefore }) => {
      const originalReadNew = importer.readNew;
      let replayIntercepts = 0;
      let realReadOffset = null;
      importer.readNew = (path, offset, size, parser, ctx) => {
        if (offset === 0 && (store.file(key)?.offset ?? 0) > 0) {
          replayIntercepts++;
          const replay = originalReadNew(path, offset, size, parser, ctx);
          return { ...replay, offset: replay.offset - 1 };
        }
        realReadOffset = offset;
        return originalReadNew(path, offset, size, parser, ctx);
      };

      const changed = await importer.scan();
      assert.equal(replayIntercepts, 1);
      assert.equal(realReadOffset, fileBefore.offset);
      assert.equal(changed, true);
      assertApplied(store, key);
    });
  });
});

describe("reader and oversized lines (#2302)", () => {
  const SMALL = { chunkBytes: 64, maxLineBytes: 512 };
  const paddedCount = (timestamp, total, padLen = 0) =>
    line({
      timestamp,
      type: "event_msg",
      payload: {
        type: "token_count",
        info: {
          total_token_usage: {
            input_tokens: total[0],
            cached_input_tokens: total[1],
            output_tokens: total[2],
          },
        },
        ...(padLen > 0 ? { pad: "p".repeat(padLen) } : {}),
      },
    });
  const sizedCount = (timestamp, total, targetBytes) => {
    const base = paddedCount(timestamp, total, 0);
    const padLen = targetBytes - Buffer.byteLength(base) - 9;
    const rec = paddedCount(timestamp, total, padLen);
    assert.equal(Buffer.byteLength(rec), targetBytes);
    return rec;
  };
  const baseCtx = () => ({ session: "s1", tree: "", model: "gpt-5.2-codex" });
  const sumByDay = (rows) => {
    const out = new Map();
    for (const r of rows) {
      const cur = out.get(r.day) ?? { counted: 0, cached: 0, messages: 0 };
      cur.counted += r.counted;
      cur.cached += r.cache_read_daily;
      cur.messages += r.messages;
      out.set(r.day, cur);
    }
    return out;
  };

  function codexFixture(limits = SMALL) {
    const dir = mkdtempSync(join(tmpdir(), "mcr-reader-"));
    const codex = join(dir, "codex");
    mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
    const file = join(codex, "2026", "12", "15", "rollout-reader.jsonl");
    const key = "codex:2026/12/15/rollout-reader.jsonl";
    const db = new DatabaseSync(":memory:");
    db.exec("PRAGMA foreign_keys=ON");
    const store = new TokenSourceStore({ db, hostRoot: ROOT });
    const importer = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, codexDir: codex });
    const originalReadNew = importer.readNew;
    importer.readNew = (path, offset, size, parser, ctx) =>
      originalReadNew(path, offset, size, parser, ctx, limits);
    return { dir, file, key, db, store, importer };
  }

  test("complete 5-chunk line under the limit at file start plus two ordinary records are all imported in one pass", async () => {
    // 5-chunk token_count (302 B = ceil(302/64) = 5 chunks <= 512 B) on 2026-12-15:
    //   r1 (100, 40, 10) -> counted (100-40)+10 = 70, cached 40, messages 1.
    //   r2 (150, 60, 25) on 2026-12-16 -> delta (50, 20, 15) -> counted 45, cached 20, messages 1.
    //   r3 (200, 90, 40) on 2026-12-16 -> delta (50, 30, 15) -> counted 35, cached 30, messages 1.
    // Totals: 2026-12-15 { counted: 70, cached: 40, messages: 1 }; 2026-12-16 { counted: 80, cached: 50, messages: 2 }.
    const r1 = paddedCount("2026-12-15T10:00:00Z", [100, 40, 10], 110);
    const r2 = paddedCount("2026-12-16T10:00:00Z", [150, 60, 25]);
    const r3 = paddedCount("2026-12-16T11:00:00Z", [200, 90, 40]);
    assert.equal(Math.ceil(Buffer.byteLength(r1) / SMALL.chunkBytes), 5);
    assert.ok(Buffer.byteLength(r1) <= SMALL.maxLineBytes);

    // Direct readNew with the 5-chunk token_count at byte 0:
    const dir = mkdtempSync(join(tmpdir(), "mcr-reader-start-"));
    try {
      const file = join(dir, "direct.jsonl");
      const content = r1 + r2 + r3;
      writeFileSync(file, content);
      const res = readNew(file, 0, Buffer.byteLength(content), (t, c) => parseCodexChunk(t, c, ROOT), baseCtx(), SMALL);
      assert.equal(res.offset, Buffer.byteLength(content));
      const days = sumByDay(res.rows);
      assert.deepEqual(days.get("2026-12-15"), { counted: 70, cached: 40, messages: 1 });
      assert.deepEqual(days.get("2026-12-16"), { counted: 80, cached: 50, messages: 2 });

      // Exact boundary: a line of exactly maxLineBytes (512 B) is still parsed whole.
      const exactFile = join(dir, "exact.jsonl");
      const exactRec = sizedCount("2026-12-15T10:00:00Z", [100, 40, 10], SMALL.maxLineBytes);
      writeFileSync(exactFile, exactRec);
      const exactRes = readNew(exactFile, 0, SMALL.maxLineBytes, (t, c) => parseCodexChunk(t, c, ROOT), baseCtx(), SMALL);
      assert.equal(exactRes.offset, SMALL.maxLineBytes);
      assert.deepEqual(sumByDay(exactRes.rows).get("2026-12-15"), { counted: 70, cached: 40, messages: 1 });
    } finally { rmSync(dir, { recursive: true, force: true }); }

    // Through TokenSourceImporter in one pass (5-chunk session_meta at byte 0 + 5-chunk token_count + 2 ordinary records):
    const f = codexFixture();
    try {
      const longMeta = line({ type: "session_meta", payload: { id: "s1", cwd: ROOT, pad: "m".repeat(230) } });
      assert.equal(Math.ceil(Buffer.byteLength(longMeta) / SMALL.chunkBytes), 5);
      const content = longMeta + turn("gpt-5.2-codex") + r1 + r2 + r3;
      writeFileSync(f.file, content);
      await f.importer.scan();
      assert.equal(f.store.file(f.key).offset, Buffer.byteLength(content));
      assert.deepEqual(f.store.dailyUsage().get("2026-12-15").codex, { counted: 70, cached: 40 });
      assert.deepEqual(f.store.dailyUsage().get("2026-12-16").codex, { counted: 80, cached: 50 });
      assert.deepEqual(f.store.rows().map((r) => [r.day, r.counted, r.messages]), [
        ["2026-12-15", 70, 1],
        ["2026-12-16", 80, 2],
      ]);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });

  test("complete line over the limit at file start is skipped whole and later records are imported", async () => {
    // Oversized line on 2026-12-15 (592 B > 512 B) is skipped whole -> state.total stays unset.
    //   r2 (150, 60, 25) on 2026-12-16 -> delta (150, 60, 25) -> counted 115, cached 60, messages 1.
    //   r3 (200, 90, 40) on 2026-12-16 -> delta (50, 30, 15) -> counted 35, cached 30, messages 1.
    // Totals: 2026-12-15 absent; 2026-12-16 { counted: 150, cached: 90, messages: 2 }; offset = EOF.
    const oversized = paddedCount("2026-12-15T10:00:00Z", [100, 40, 10], 400);
    const r2 = paddedCount("2026-12-16T10:00:00Z", [150, 60, 25]);
    const r3 = paddedCount("2026-12-16T11:00:00Z", [200, 90, 40]);
    assert.ok(Buffer.byteLength(oversized) > SMALL.maxLineBytes);

    // Direct readNew with oversized token_count at byte 0 (plus maxLineBytes + 1 exact boundary):
    const dir = mkdtempSync(join(tmpdir(), "mcr-reader-over-"));
    try {
      const file = join(dir, "direct.jsonl");
      const content = oversized + r2 + r3;
      writeFileSync(file, content);
      const res = readNew(file, 0, Buffer.byteLength(content), (t, c) => parseCodexChunk(t, c, ROOT), baseCtx(), SMALL);
      assert.equal(res.offset, Buffer.byteLength(content));
      const days = sumByDay(res.rows);
      assert.equal(days.get("2026-12-15"), undefined);
      assert.deepEqual(days.get("2026-12-16"), { counted: 150, cached: 90, messages: 2 });

      const overByOne = sizedCount("2026-12-15T10:00:00Z", [100, 40, 10], SMALL.maxLineBytes + 1);
      const boundFile = join(dir, "over-by-one.jsonl");
      writeFileSync(boundFile, overByOne + r2);
      const boundRes = readNew(boundFile, 0, Buffer.byteLength(overByOne + r2), (t, c) => parseCodexChunk(t, c, ROOT), baseCtx(), SMALL);
      assert.equal(boundRes.offset, Buffer.byteLength(overByOne + r2));
      assert.equal(sumByDay(boundRes.rows).get("2026-12-15"), undefined);
      assert.deepEqual(sumByDay(boundRes.rows).get("2026-12-16"), { counted: 115, cached: 60, messages: 1 });
    } finally { rmSync(dir, { recursive: true, force: true }); }

    // Through TokenSourceImporter with oversized line at byte 0:
    const f = codexFixture();
    try {
      const content = oversized + meta(ROOT) + turn("gpt-5.2-codex") + r2 + r3;
      writeFileSync(f.file, content);
      await f.importer.scan();
      assert.equal(f.store.file(f.key).offset, Buffer.byteLength(content));
      assert.equal(f.store.dailyUsage().get("2026-12-15"), undefined);
      assert.deepEqual(f.store.dailyUsage().get("2026-12-16").codex, { counted: 150, cached: 90 });
      assert.deepEqual(f.store.rows().map((r) => [r.day, r.counted, r.messages]), [["2026-12-16", 150, 2]]);
    } finally { rmSync(f.dir, { recursive: true, force: true }); }
  });

  test("a pass starting directly at the long line (offset = start of line) parses under-limit and skips over-limit without stalling", async () => {
    const prefix = meta(ROOT) + turn("gpt-5.2-codex") + paddedCount("2026-12-14T10:00:00Z", [40, 10, 5]);
    const prefixSize = Buffer.byteLength(prefix);
    const r2 = paddedCount("2026-12-16T10:00:00Z", [150, 60, 25]);
    const r3 = paddedCount("2026-12-16T11:00:00Z", [200, 90, 40]);

    // Shape A: 5-chunk line under the limit starting directly at stored offset.
    //   2026-12-14: (40, 10, 5) -> counted 35, cached 10.
    //   2026-12-15: r1 (100, 40, 10) - (40, 10, 5) = (60, 30, 5) -> counted 35, cached 30, messages 1.
    //   2026-12-16: r2 (50, 20, 15) -> 45, 20; r3 (50, 30, 15) -> 35, 30 => counted 80, cached 50, messages 2.
    const fUnder = codexFixture();
    try {
      const r1 = paddedCount("2026-12-15T10:00:00Z", [100, 40, 10], 110);
      writeFileSync(fUnder.file, prefix);
      await fUnder.importer.scan();
      assert.equal(fUnder.store.file(fUnder.key).offset, prefixSize);
      assert.deepEqual(fUnder.store.dailyUsage().get("2026-12-14").codex, { counted: 35, cached: 10 });

      appendFileSync(fUnder.file, r1 + r2 + r3);
      await fUnder.importer.scan();
      assert.equal(fUnder.store.file(fUnder.key).offset, Buffer.byteLength(prefix + r1 + r2 + r3));
      assert.deepEqual(fUnder.store.dailyUsage().get("2026-12-14").codex, { counted: 35, cached: 10 });
      assert.deepEqual(fUnder.store.dailyUsage().get("2026-12-15").codex, { counted: 35, cached: 30 });
      assert.deepEqual(fUnder.store.dailyUsage().get("2026-12-16").codex, { counted: 80, cached: 50 });
    } finally { rmSync(fUnder.dir, { recursive: true, force: true }); }

    // Shape B: oversized line (> 512 B) starting directly at stored offset.
    //   oversized on 2026-12-15 skipped -> total remains (40, 10, 5).
    //   2026-12-16: r2 (150, 60, 25) - (40, 10, 5) = (110, 50, 20) -> counted 80, cached 50;
    //               r3 (200, 90, 40) - (150, 60, 25) = (50, 30, 15) -> counted 35, cached 30 => counted 115, cached 80.
    const fOver = codexFixture();
    try {
      const oversized = paddedCount("2026-12-15T10:00:00Z", [100, 40, 10], 400);
      writeFileSync(fOver.file, prefix);
      await fOver.importer.scan();
      assert.equal(fOver.store.file(fOver.key).offset, prefixSize);

      appendFileSync(fOver.file, oversized + r2 + r3);
      await fOver.importer.scan();
      assert.equal(fOver.store.file(fOver.key).offset, Buffer.byteLength(prefix + oversized + r2 + r3));
      assert.deepEqual(fOver.store.dailyUsage().get("2026-12-14").codex, { counted: 35, cached: 10 });
      assert.equal(fOver.store.dailyUsage().get("2026-12-15"), undefined);
      assert.deepEqual(fOver.store.dailyUsage().get("2026-12-16").codex, { counted: 115, cached: 80 });
    } finally { rmSync(fOver.dir, { recursive: true, force: true }); }
  });

  test("an unfinished long last line stops before it; completing it parses under-limit or skips over-limit on the next pass", async () => {
    const prefix = meta(ROOT) + turn("gpt-5.2-codex") + paddedCount("2026-12-15T10:00:00Z", [50, 10, 5]);
    const prefixSize = Buffer.byteLength(prefix);

    // 4a) Unfinished long line under the limit (302 B, split at 200 B across > 3 chunks):
    //   Pass 1: 2026-12-15 { counted: 45, cached: 10 }, offset = prefixSize.
    //   Pass 2 (completed + follow): 2026-12-16 = (60,20,10)->50,20 + (30,10,5)->25,10 = { counted: 75, cached: 30 }.
    const fUnder = codexFixture();
    try {
      const longLine = paddedCount("2026-12-16T10:00:00Z", [110, 30, 15], 110);
      const follow = paddedCount("2026-12-16T11:00:00Z", [140, 40, 20]);
      writeFileSync(fUnder.file, prefix + longLine.slice(0, 200));
      await fUnder.importer.scan();
      assert.equal(fUnder.store.file(fUnder.key).offset, prefixSize);
      assert.deepEqual(fUnder.store.dailyUsage().get("2026-12-15").codex, { counted: 45, cached: 10 });
      assert.equal(fUnder.store.dailyUsage().get("2026-12-16"), undefined);

      appendFileSync(fUnder.file, longLine.slice(200) + follow);
      await fUnder.importer.scan();
      assert.equal(fUnder.store.file(fUnder.key).offset, Buffer.byteLength(prefix + longLine + follow));
      assert.deepEqual(fUnder.store.dailyUsage().get("2026-12-16").codex, { counted: 75, cached: 30 });
    } finally { rmSync(fUnder.dir, { recursive: true, force: true }); }

    // 4b) Unfinished long line ALREADY over the limit (600 B > 512 B with no newline yet):
    //   Pass 1: never skipped while unfinished; offset stays prefixSize.
    //   Pass 2 (completed to ~692 B + follow on 2026-12-17): overLine skipped, 2026-12-16 absent,
    //           2026-12-17 = (140,40,20) - (50,10,5) = (90,30,15) -> { counted: 75, cached: 30 }.
    const fOver = codexFixture();
    try {
      const overLine = paddedCount("2026-12-16T10:00:00Z", [110, 30, 15], 500);
      const follow = paddedCount("2026-12-17T10:00:00Z", [140, 40, 20]);
      assert.ok(Buffer.byteLength(overLine.slice(0, 600)) > SMALL.maxLineBytes);
      writeFileSync(fOver.file, prefix + overLine.slice(0, 600));
      await fOver.importer.scan();
      assert.equal(fOver.store.file(fOver.key).offset, prefixSize);
      assert.deepEqual(fOver.store.dailyUsage().get("2026-12-15").codex, { counted: 45, cached: 10 });
      assert.equal(fOver.store.dailyUsage().get("2026-12-16"), undefined);

      appendFileSync(fOver.file, overLine.slice(600) + follow);
      await fOver.importer.scan();
      assert.equal(fOver.store.file(fOver.key).offset, Buffer.byteLength(prefix + overLine + follow));
      assert.equal(fOver.store.dailyUsage().get("2026-12-16"), undefined);
      assert.deepEqual(fOver.store.dailyUsage().get("2026-12-17").codex, { counted: 75, cached: 30 });
    } finally { rmSync(fOver.dir, { recursive: true, force: true }); }
  });

  test("a stored offset inside a line ignores the remainder without error and imports following records", async () => {
    const prefix = meta(ROOT) + turn("gpt-5.2-codex") + paddedCount("2026-12-15T10:00:00Z", [50, 10, 5]);
    const prefixSize = Buffer.byteLength(prefix);
    const follow = paddedCount("2026-12-17T10:00:00Z", [130, 40, 20]);

    // 5a) Remainder <= maxLineBytes (mid-line remainder is skipped without reaching parser):
    //   2026-12-15 stays { counted: 45, cached: 10 }; 2026-12-16 absent;
    //   2026-12-17 = (130,40,20) - (50,10,5) = (80,30,15) -> { counted: 65, cached: 30 }.
    const fShort = codexFixture();
    try {
      const midLine = paddedCount("2026-12-16T10:00:00Z", [100, 30, 15], 110);
      writeFileSync(fShort.file, prefix);
      await fShort.importer.scan();
      const full = prefix + midLine + follow;
      writeFileSync(fShort.file, full);
      const midOffset = prefixSize + 20;
      assert.ok(midLine.slice(20).includes('"token_count"'));
      fShort.db.prepare("UPDATE token_source_files SET offset=?, size=?, mtime_ms=0 WHERE path=?").run(midOffset, midOffset, fShort.key);

      await fShort.importer.scan();
      assert.equal(fShort.importer.error, null);
      assert.equal(fShort.store.file(fShort.key).offset, Buffer.byteLength(full));
      assert.deepEqual(fShort.store.dailyUsage().get("2026-12-15").codex, { counted: 45, cached: 10 });
      assert.equal(fShort.store.dailyUsage().get("2026-12-16"), undefined);
      assert.deepEqual(fShort.store.dailyUsage().get("2026-12-17").codex, { counted: 65, cached: 30 });
    } finally { rmSync(fShort.dir, { recursive: true, force: true }); }

    // 5b) Remainder > maxLineBytes (skipped whole up to its newline, following record imported):
    const fLong = codexFixture();
    try {
      const hugeLine = paddedCount("2026-12-16T10:00:00Z", [100, 30, 15], 600);
      writeFileSync(fLong.file, prefix);
      await fLong.importer.scan();
      const full = prefix + hugeLine + follow;
      writeFileSync(fLong.file, full);
      const midOffset = prefixSize + 80;
      assert.ok(Buffer.byteLength(hugeLine) - 80 > SMALL.maxLineBytes);
      fLong.db.prepare("UPDATE token_source_files SET offset=?, size=?, mtime_ms=0 WHERE path=?").run(midOffset, midOffset, fLong.key);

      await fLong.importer.scan();
      assert.equal(fLong.importer.error, null);
      assert.equal(fLong.store.file(fLong.key).offset, Buffer.byteLength(full));
      assert.equal(fLong.store.dailyUsage().get("2026-12-16"), undefined);
      assert.deepEqual(fLong.store.dailyUsage().get("2026-12-17").codex, { counted: 65, cached: 30 });
    } finally { rmSync(fLong.dir, { recursive: true, force: true }); }

    // 5c) Claude parser with mid-line offset (remainder still contains "assistant" and "usage"):
    //   Following message: input 4, output 6, cache_read 20 -> counted 10, cache_read 20, messages 1.
    const dir = mkdtempSync(join(tmpdir(), "mcr-reader-claude-"));
    try {
      const file = join(dir, "agent-mid.jsonl");
      const first = line({ timestamp: "2026-12-16T10:00:00Z", type: "assistant", cwd: ROOT, message: { id: "m1", model: "claude-test", usage: { input_tokens: 99, output_tokens: 99, cache_read_input_tokens: 99 } } });
      const second = line({ timestamp: "2026-12-17T10:00:00Z", type: "assistant", cwd: ROOT, message: { id: "m2", model: "claude-test", usage: { input_tokens: 4, output_tokens: 6, cache_read_input_tokens: 20 } } });
      writeFileSync(file, first + second);
      assert.ok(first.slice(10).includes('"assistant"') && first.slice(10).includes('"usage"'));
      const res = readNew(file, 10, Buffer.byteLength(first + second), (t, c) => parseClaudeChunk(t, c, ROOT, "mid"), {}, SMALL);
      assert.equal(res.offset, Buffer.byteLength(first + second));
      assert.equal(res.rows.length, 1);
      assert.deepEqual([res.rows[0].day, res.rows[0].counted, res.rows[0].cache_read, res.rows[0].messages], ["2026-12-17", 10, 20, 1]);
    } finally { rmSync(dir, { recursive: true, force: true }); }

    // 5d) Valid JSON suffix after a legacy mid-line offset (spaces before a valid token_count JSON line):
    //   The remainder is skipped without reaching parser, so 2026-12-16 stays absent and 2026-12-17 keeps full delta (65, 30).
    const fValidSuffix = codexFixture();
    try {
      const validSuffix = paddedCount("2026-12-16T10:00:00Z", [90, 25, 10]);
      const paddedLine = " ".repeat(80) + validSuffix;
      writeFileSync(fValidSuffix.file, prefix);
      await fValidSuffix.importer.scan();
      const full = prefix + paddedLine + follow;
      writeFileSync(fValidSuffix.file, full);
      const midOffset = prefixSize + 64;
      fValidSuffix.db.prepare("UPDATE token_source_files SET offset=?, size=?, mtime_ms=0 WHERE path=?").run(midOffset, midOffset, fValidSuffix.key);

      await fValidSuffix.importer.scan();
      assert.equal(fValidSuffix.importer.error, null);
      assert.equal(fValidSuffix.store.file(fValidSuffix.key).offset, Buffer.byteLength(full));
      assert.deepEqual(fValidSuffix.store.dailyUsage().get("2026-12-15").codex, { counted: 45, cached: 10 });
      assert.equal(fValidSuffix.store.dailyUsage().get("2026-12-16"), undefined);
      assert.deepEqual(fValidSuffix.store.dailyUsage().get("2026-12-17").codex, { counted: 65, cached: 30 });
    } finally { rmSync(fValidSuffix.dir, { recursive: true, force: true }); }

    // 5e) Unfinished legacy mid-line remainder (no newline yet): returns original non-newline offset without calling parser,
    //   and once its terminating newline + following record arrive, skips the remainder and imports the following record.
    const uDir = mkdtempSync(join(tmpdir(), "mcr-reader-mid-unfinished-"));
    try {
      const file = join(uDir, "mid-unfinished.jsonl");
      const validSuffix = paddedCount("2026-12-16T10:00:00Z", [90, 25, 10]);
      const noNewline = " ".repeat(80) + validSuffix.slice(0, -1);
      writeFileSync(file, prefix + noNewline);
      const midOffset = prefixSize + 64;
      let parserCalls = 0;
      const res1 = readNew(
        file,
        midOffset,
        Buffer.byteLength(prefix + noNewline),
        (t, c) => { parserCalls++; return parseCodexChunk(t, c, ROOT); },
        { ...baseCtx(), total: { input: 50, cache_read: 10, cache_creation: 0, output: 5, reasoning: 0 }, cached_total: 10 },
        SMALL,
      );
      assert.equal(res1.offset, midOffset);
      assert.equal(parserCalls, 0);
      assert.equal(res1.rows.length, 0);

      appendFileSync(file, "\n" + follow);
      const fullSize = Buffer.byteLength(prefix + noNewline + "\n" + follow);
      const res2 = readNew(
        file,
        res1.offset,
        fullSize,
        (t, c) => { parserCalls++; return parseCodexChunk(t, c, ROOT); },
        res1.ctx,
        SMALL,
      );
      assert.equal(res2.offset, fullSize);
      assert.equal(sumByDay(res2.rows).get("2026-12-16"), undefined);
      assert.deepEqual(sumByDay(res2.rows).get("2026-12-17"), { counted: 65, cached: 30, messages: 1 });
    } finally { rmSync(uDir, { recursive: true, force: true }); }
  });

  test("memory bound: readChunk requests never exceed chunkBytes, no Buffer.concat duplication, and oversized lines are scanned without buffering", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-reader-mem-"));
    try {
      const file = join(dir, "bounded.jsonl");
      const r1 = paddedCount("2026-12-15T10:00:00Z", [100, 40, 10], 110);
      const exact = sizedCount("2026-12-15T10:30:00Z", [120, 50, 15], SMALL.maxLineBytes);
      const huge = paddedCount("2026-12-15T11:00:00Z", [999, 999, 999], 10100);
      const r2 = paddedCount("2026-12-16T10:00:00Z", [150, 60, 25]);
      const content = r1 + exact + huge + r2;
      const size = Buffer.byteLength(content);
      writeFileSync(file, content);

      const calls = [];
      let maxParserUtf8Bytes = 0;
      let concatCalls = 0;
      let maxConcatSimultaneousBytes = 0;
      const spyRead = (p, off, len) => {
        calls.push({ off, len });
        return readChunk(p, off, len);
      };
      const spyParser = (text, ctx) => {
        maxParserUtf8Bytes = Math.max(maxParserUtf8Bytes, Buffer.byteLength(text));
        return parseCodexChunk(text, ctx, ROOT);
      };

      const origConcat = Buffer.concat;
      Buffer.concat = function (list, totalLength) {
        concatCalls++;
        const inputBytes = list.reduce((sum, item) => sum + item.byteLength, 0);
        const out = origConcat.call(this, list, totalLength);
        maxConcatSimultaneousBytes = Math.max(maxConcatSimultaneousBytes, inputBytes + out.byteLength);
        return out;
      };
      let res;
      try {
        res = readNew(file, 0, size, spyParser, baseCtx(), { ...SMALL, read: spyRead });
      } finally {
        Buffer.concat = origConcat;
      }

      const maxReadBytes = Math.max(...calls.map((c) => c.len));
      assert.equal(res.offset, size);
      assert.equal(calls.length, Math.ceil(size / SMALL.chunkBytes));
      assert.equal(maxReadBytes, SMALL.chunkBytes);
      assert.ok(calls.every((c) => c.len > 0 && c.len <= SMALL.chunkBytes));
      assert.equal(calls[0].off, 0);
      for (let i = 1; i < calls.length; i++) assert.equal(calls[i].off, calls[i - 1].off + calls[i - 1].len);
      assert.equal(calls.reduce((sum, c) => sum + c.len, 0), size);
      assert.equal(concatCalls, 0);
      assert.equal(maxConcatSimultaneousBytes, 0);
      assert.equal(maxParserUtf8Bytes, SMALL.maxLineBytes);
      assert.ok(maxReadBytes + maxParserUtf8Bytes + maxConcatSimultaneousBytes <= SMALL.chunkBytes + SMALL.maxLineBytes);
      assert.deepEqual(sumByDay(res.rows).get("2026-12-15"), { counted: 85, cached: 50, messages: 2 });
      assert.deepEqual(sumByDay(res.rows).get("2026-12-16"), { counted: 30, cached: 10, messages: 1 });

      // Non-Latin-1 UTF-8 lines within maxLineBytes (even above maxLineBytes / 2, where V8 stores two-byte UTF-16)
      // are parsed whole — including with a multi-byte character split across a chunk boundary — while maxLineBytes + 1
      // is skipped whole.
      const makeEuroLine = (timestamp, total, prefixA, suffixA) =>
        line({
          timestamp,
          type: "event_msg",
          payload: {
            type: "token_count",
            info: {
              total_token_usage: {
                input_tokens: total[0],
                cached_input_tokens: total[1],
                output_tokens: total[2],
              },
            },
            pad: "a".repeat(prefixA) + "\u20AC" + "a".repeat(suffixA),
          },
        });
      const baseEuro = makeEuroLine("2026-12-15T10:00:00Z", [100, 40, 10], 0, 0);
      const exactEuroPad = SMALL.maxLineBytes - Buffer.byteLength(baseEuro);
      const euroOffsetInBase = Buffer.byteLength(baseEuro.slice(0, baseEuro.indexOf("\u20AC")));
      const splitPrefixA = SMALL.chunkBytes - 1 - (euroOffsetInBase % SMALL.chunkBytes);
      const exactEuroLine = makeEuroLine("2026-12-15T10:00:00Z", [100, 40, 10], splitPrefixA, exactEuroPad - splitPrefixA);
      const overEuroLine = makeEuroLine("2026-12-15T10:00:00Z", [100, 40, 10], splitPrefixA, exactEuroPad - splitPrefixA + 1);
      assert.equal(Buffer.byteLength(exactEuroLine), SMALL.maxLineBytes);
      assert.ok(exactEuroLine.length * 2 > SMALL.maxLineBytes);
      assert.equal(Buffer.byteLength(overEuroLine), SMALL.maxLineBytes + 1);

      const exactEuroFile = join(dir, "exact-euro-utf8.jsonl");
      const exactEuroContent = exactEuroLine + r2;
      writeFileSync(exactEuroFile, exactEuroContent);
      let exactEuroDecoded = "";
      const exactEuroRes = readNew(
        exactEuroFile,
        0,
        Buffer.byteLength(exactEuroContent),
        (t, c) => {
          exactEuroDecoded += t;
          return parseCodexChunk(t, c, ROOT);
        },
        baseCtx(),
        SMALL,
      );
      assert.equal(exactEuroDecoded, exactEuroContent);
      assert.equal(exactEuroRes.offset, Buffer.byteLength(exactEuroContent));
      assert.deepEqual(sumByDay(exactEuroRes.rows).get("2026-12-15"), { counted: 70, cached: 40, messages: 1 });
      assert.deepEqual(sumByDay(exactEuroRes.rows).get("2026-12-16"), { counted: 45, cached: 20, messages: 1 });

      // Same exact-limit UTF-8 line when chunkBytes === maxLineBytes (single-chunk path):
      const singleChunkRes = readNew(
        exactEuroFile,
        0,
        Buffer.byteLength(exactEuroContent),
        (t, c) => parseCodexChunk(t, c, ROOT),
        baseCtx(),
        { chunkBytes: SMALL.maxLineBytes, maxLineBytes: SMALL.maxLineBytes },
      );
      assert.equal(singleChunkRes.offset, Buffer.byteLength(exactEuroContent));
      assert.deepEqual(sumByDay(singleChunkRes.rows).get("2026-12-15"), { counted: 70, cached: 40, messages: 1 });
      assert.deepEqual(sumByDay(singleChunkRes.rows).get("2026-12-16"), { counted: 45, cached: 20, messages: 1 });

      // maxLineBytes + 1 UTF-8 line with euro sign is skipped whole:
      const overEuroFile = join(dir, "over-euro-utf8.jsonl");
      const overEuroContent = overEuroLine + r2;
      writeFileSync(overEuroFile, overEuroContent);
      const overEuroRes = readNew(
        overEuroFile,
        0,
        Buffer.byteLength(overEuroContent),
        (t, c) => parseCodexChunk(t, c, ROOT),
        baseCtx(),
        SMALL,
      );
      assert.equal(overEuroRes.offset, Buffer.byteLength(overEuroContent));
      assert.equal(sumByDay(overEuroRes.rows).get("2026-12-15"), undefined);
      assert.deepEqual(sumByDay(overEuroRes.rows).get("2026-12-16"), { counted: 115, cached: 60, messages: 1 });

      // Multi-byte UTF-8 character split across a 64-byte chunk boundary decodes intact once assembled:
      const utf8File = join(dir, "split-utf8.jsonl");
      const emoji = "\u{1F680}";
      const utf8Line = line({
        timestamp: "2026-12-15T10:00:00Z",
        type: "event_msg",
        payload: {
          pad: "a".repeat(30) + emoji.repeat(10),
          type: "token_count",
          info: { total_token_usage: { input_tokens: 100, cached_input_tokens: 40, output_tokens: 10 } },
        },
      });
      writeFileSync(utf8File, utf8Line);
      let decodedUtf8 = "";
      const utf8Res = readNew(
        utf8File,
        0,
        Buffer.byteLength(utf8Line),
        (t, c) => { decodedUtf8 += t; return parseCodexChunk(t, c, ROOT); },
        baseCtx(),
        SMALL,
      );
      assert.equal(decodedUtf8, utf8Line);
      assert.equal(utf8Res.offset, Buffer.byteLength(utf8Line));
      assert.deepEqual(sumByDay(utf8Res.rows).get("2026-12-15"), { counted: 70, cached: 40, messages: 1 });

      // Unfinished 10 KiB line: still bounded to <= 64 B per readChunk, 0 bytes passed to parser, offset stays 0.
      const unfinishedFile = join(dir, "unfinished-huge.jsonl");
      const unfinishedBytes = 10240;
      writeFileSync(unfinishedFile, "x".repeat(unfinishedBytes));
      const uCalls = [];
      let uParserCalls = 0;
      const uRes = readNew(
        unfinishedFile,
        0,
        unfinishedBytes,
        (t, c) => { uParserCalls++; return parseCodexChunk(t, c, ROOT); },
        baseCtx(),
        { ...SMALL, read: (p, off, len) => { uCalls.push(len); return readChunk(p, off, len); } },
      );
      assert.equal(uRes.offset, 0);
      assert.equal(uParserCalls, 0);
      assert.equal(uCalls.length, unfinishedBytes / SMALL.chunkBytes);
      assert.ok(uCalls.every((len) => len === SMALL.chunkBytes));
    } finally { rmSync(dir, { recursive: true, force: true }); }
  });
});

describe("agy (Gemini) protobuf decoder and SQLite importer (#2298)", () => {
  function pbVarint(n) {
    let v = BigInt(n);
    const out = [];
    do {
      let byte = Number(v & 0x7fn);
      v >>= 7n;
      if (v > 0n) byte |= 0x80;
      out.push(byte);
    } while (v > 0n);
    return Uint8Array.from(out);
  }
  const pbConcat = (...parts) => Buffer.concat(parts.map((p) => Buffer.from(p)));
  const pbTag = (field, wire) => pbVarint((BigInt(field) << 3n) | BigInt(wire));
  const pbFieldVarint = (field, val) => pbConcat(pbTag(field, 0), pbVarint(val));
  const pbFieldI64 = (field, bytes) => pbConcat(pbTag(field, 1), bytes);
  const pbFieldBytes = (field, bytes) => pbConcat(pbTag(field, 2), pbVarint(bytes.length), bytes);
  const pbFieldStr = (field, text) => pbFieldBytes(field, Buffer.from(text, "utf8"));
  const pbFieldI32 = (field, bytes) => pbConcat(pbTag(field, 5), bytes);
  const pbTimestamp = (iso) => {
    const ms = Date.parse(iso);
    const sec = BigInt(Math.floor(ms / 1000));
    const nanos = BigInt((ms % 1000) * 1e6);
    return pbConcat(pbFieldVarint(1, sec), pbFieldVarint(2, nanos));
  };
  const pbLabel = (k, v) => pbFieldBytes(20, pbConcat(pbFieldStr(1, k), pbFieldStr(2, v)));
  const buildGenBlob = ({ input, cached, output, f6, f9, f10, timestampBytes, model, extraLabels = [] }) => {
    const usageParts = [];
    if (input !== undefined) usageParts.push(pbFieldVarint(1, input));
    if (cached !== undefined) usageParts.push(pbFieldVarint(2, cached));
    if (output !== undefined) usageParts.push(pbFieldVarint(3, output));
    if (f6 !== undefined) usageParts.push(pbFieldVarint(6, f6));
    if (timestampBytes !== undefined) usageParts.push(pbFieldBytes(7, timestampBytes));
    usageParts.push(pbFieldBytes(8, pbFieldStr(1, "sessionID")));
    if (f9 !== undefined) usageParts.push(pbFieldVarint(9, f9));
    if (f10 !== undefined) usageParts.push(pbFieldVarint(10, f10));
    const outerParts = [pbFieldBytes(4, pbConcat(...usageParts))];
    if (input !== undefined) outerParts.push(pbFieldVarint(3, input));
    if (model !== undefined) outerParts.push(pbLabel("model_enum", model));
    for (const [k, v] of extraLabels) outerParts.push(pbLabel(k, v));
    return pbFieldBytes(1, pbConcat(...outerParts));
  };

  test("decodeProtobuf handles wire types 0, 1, 2, 5 including 64-bit varints and returns null on truncated input", () => {
    const max64 = 0xffffffffffffffffn;
    const i64 = Uint8Array.from([1, 2, 3, 4, 5, 6, 7, 8]);
    const i32 = Uint8Array.from([9, 10, 11, 12]);
    const payload = pbConcat(
      pbFieldVarint(1, 1532),
      pbFieldVarint(2, max64),
      pbFieldI64(3, i64),
      pbFieldStr(4, "hello"),
      pbFieldI32(5, i32),
      pbFieldStr(4, "world"),
    );
    const decoded = decodeProtobuf(payload);
    assert.ok(decoded instanceof Map);
    assert.equal(decoded.get(1)[0].wireType, 0);
    assert.equal(decoded.get(1)[0].value, 1532n);
    assert.equal(decoded.get(2)[0].value, max64);
    assert.equal(decoded.get(3)[0].wireType, 1);
    assert.deepEqual([...decoded.get(3)[0].value], [...i64]);
    assert.equal(decoded.get(4).length, 2);
    assert.equal(Buffer.from(decoded.get(4)[0].value).toString("utf8"), "hello");
    assert.equal(Buffer.from(decoded.get(4)[1].value).toString("utf8"), "world");
    assert.equal(decoded.get(5)[0].wireType, 5);
    assert.deepEqual([...decoded.get(5)[0].value], [...i32]);
    assert.equal(decodeProtobuf(new Uint8Array(0)).size, 0);

    // Truncated or malformed blobs never throw and return null.
    const badInputs = [
      Uint8Array.from([0x08, 0x80]), // truncated varint
      Uint8Array.from([0x08, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0x02]), // > 64-bit varint
      pbConcat(pbTag(3, 1), Uint8Array.from([1, 2, 3, 4, 5])), // truncated I64
      pbConcat(pbTag(4, 2), pbVarint(10), Buffer.from("abc")), // truncated LEN
      pbConcat(pbTag(5, 5), Uint8Array.from([9, 10])), // truncated I32
      Uint8Array.from([0x0b]), // unsupported wire type 3
      Uint8Array.from([0x00, 0x01]), // field 0
      null,
      "not-bytes",
    ];
    for (const bad of badInputs) assert.equal(decodeProtobuf(bad), null);
  });

  test("parseAgyGeneration decodes both nested Timestamp and text timestamps, extra counters, missing fields and truncated blobs", () => {
    // Nested Timestamp at 2026-12-15T23:30:00Z -> 00:30 CET on 2026-12-16 in Europe/Berlin.
    const nestedBlob = buildGenBlob({
      input: 1532,
      cached: 18284,
      output: 1016,
      f6: 24,
      f9: 603,
      f10: 413,
      timestampBytes: pbTimestamp("2026-12-15T23:30:00.250Z"),
      model: "gemini-2.5-pro",
      extraLabels: [["request_id", "req-secret-1"], ["cascade_id", "cas-1"]],
    });
    const parsedNested = parseAgyRecord(nestedBlob);
    assert.equal(parsedNested.ok, true);
    assert.equal(parsedNested.row.day, "2026-12-16");
    assert.equal(parsedNested.row.agent, "agy");
    assert.equal(parsedNested.row.model, "gemini-2.5-pro");
    assert.equal(parsedNested.row.input, 1532);
    assert.equal(parsedNested.row.cache_read, 18284);
    assert.equal(parsedNested.row.cache_read_reported, 1);
    assert.equal(parsedNested.row.output, 1016);
    assert.equal(parsedNested.row.counted, 1532 + 1016);
    assert.equal(parsedNested.row.agy_f6, 24);
    assert.equal(parsedNested.row.agy_f9, 603);
    assert.equal(parsedNested.row.agy_f10, 413);
    assert.equal(JSON.stringify(parsedNested).includes("sessionID"), false);
    assert.equal(JSON.stringify(parsedNested).includes("req-secret-1"), false);

    // 23-byte ISO text timestamp at 2026-12-15T22:30:00.00Z -> 23:30 CET still on 2026-12-15; missing cache and model_enum.
    const textBlob = buildGenBlob({
      input: 100,
      output: 50,
      timestampBytes: Buffer.from("2026-12-15T22:30:00.00Z", "utf8"),
    });
    const parsedText = parseAgyRecord(textBlob);
    assert.equal(parsedText.ok, true);
    assert.equal(parsedText.row.day, "2026-12-15");
    assert.equal(parsedText.row.model, "unknown");
    assert.equal(parsedText.row.counted, 150);
    assert.equal(parsedText.row.cache_read, null);
    assert.equal(parsedText.row.cache_read_reported, 0);
    assert.equal(decodeAgyTimestamp(Buffer.from("2026-12-15T10:15:30.123", "utf8")), "2026-12-15T10:15:30.123Z");

    // Truncated generation blob returns unreadable without throwing.
    assert.deepEqual(parseAgyRecord(nestedBlob.subarray(0, 8)), { ok: false, reason: "unreadable" });
  });

  function seedLegacy(store, key, blob) {
    const { row, iso, generationKeys } = parseAgyGeneration(blob);
    const first_hash = createHash("sha256").update(blob).digest("hex");
    const session = { ...row, started_at: iso, ended_at: iso, ended_ms: Date.parse(iso) };
    store.apply(key, { size: 1, mtime_ms: 1, offset: 1, ctx: { first_idx: 1, last_idx: 1, first_hash } },
      [row], { session, generationKeys });
    return first_hash;
  }

  for (const [mode, change, reason] of [
    ["legacy", "changed first row without later rows", "legacy_source_changed"],
    ["legacy", "changed first row", "legacy_source_changed"],
    ["legacy", "missing first row", "legacy_source_changed"],
    ["legacy", "missing table", "legacy_source_changed"],
    ["legacy", "unsupported schema", "legacy_source_changed"],
    ["legacy", "truncated database", "legacy_source_changed"],
    ["legacy", "shorter database", "legacy_source_changed"],
    ["legacy", "offset past end", "legacy_source_changed"],
    ["generation", "missing table", "missing_gen_metadata_table"],
    ["generation", "unsupported schema", "unsupported_schema"],
  ]) {
    test(`agy ${mode} history survives replacement with ${change}`, async t => {
      const dir = mkdtempSync(join(tmpdir(), "mcr-agy-history-"));
      const db = new DatabaseSync(":memory:");
      t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
      const store = new TokenSourceStore({ db });
      const importer = new TokenSourceImporter({ store, agyDir: dir, tmpDir: dir });
      const key = agyFileKey("history.db");
      // The replacement reuses idx 1 with a different creation time.
      const blob = input => buildGenBlob({
        input, timestampBytes: pbTimestamp(input === 9 ? "2026-12-15T11:01Z" : "2026-12-15T11:00Z"),
        extraLabels: [["request_id", "request-" + input]] });
      const replace = (rows, schema = "CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)") => {
        const file = join(dir, "replacement");
        const source = new DatabaseSync(file);
        try {
          source.exec(schema);
          for (const [idx, input] of rows) source.prepare("INSERT INTO gen_metadata VALUES(?,?)").run(idx, blob(input));
        } finally { source.close(); }
        renameSync(file, join(dir, "history.db"));
      };
      if (mode === "legacy") seedLegacy(store, key, blob(7));
      const original = [[1, 7], [2, 5]];
      replace(original);
      await importer.scan();
      assert.equal(store.byDay().get("2026-12-15").agy, 12);
      const history = () => [
        db.prepare("SELECT * FROM token_source_usage WHERE path=? ORDER BY input").all(key),
        db.prepare("SELECT * FROM token_source_activity WHERE path=?").all(key),
        mode === "legacy"
          ? db.prepare("SELECT * FROM token_source_generations WHERE path=? ORDER BY gen_key").all(key)
          : db.prepare("SELECT * FROM token_source_agy_generations WHERE file_id=? ORDER BY generation_ref").all(key),
      ];
      assert.ok(history().every(rows => rows.length > 0));
      const before = JSON.stringify(history());
      switch (change) {
        case "changed first row without later rows":
          renameSync(join(dir, "history.db"), join(dir, "original"));
          replace([[1, 9]]);
          break;
        case "changed first row": replace([[1, 9], [2, 5]]); break;
        case "missing first row": replace([[2, 5]]); break;
        case "missing table": replace([], "CREATE TABLE unrelated(id INTEGER)"); break;
        case "unsupported schema": replace([], "CREATE TABLE gen_metadata(idx TEXT, data BLOB)"); break;
        case "truncated database": truncateSync(join(dir, "history.db"), 100); break;
        case "shorter database": replace([[1, 7]]); break;
        case "offset past end":
          db.prepare("UPDATE token_source_files SET offset=99 WHERE path=?").run(key);
          replace(original);
          break;
      }
      const cursor = store.file(key);
      const apply = t.mock.method(store, "apply");
      await importer.scan();
      assert.ok(apply.mock.calls.every(call => !call.arguments[3]?.reset));
      assert.equal(JSON.stringify(history()), before);
      assert.deepEqual(store.diagnostics("agy").map(d => [d.reason, d.count]), [[reason, 1]]);
      if (mode === "legacy") {
        assert.deepEqual(store.file(key), cursor);
        const reopened = new TokenSourceStore({ db });
        const restarted = new TokenSourceImporter({ store: reopened, agyDir: dir, tmpDir: dir });
        if (change === "changed first row") replace([[1, 9], [2, 5], [3, 20]]);
        await restarted.scan();
        assert.deepEqual(store.file(key), cursor);
        assert.equal(JSON.stringify(history()), before);
        assert.deepEqual(store.diagnostics("agy").map(d => [d.reason, d.count]), [[reason, 1]]);
        if (change === "offset past end") return;
        if (change === "changed first row without later rows") {
          renameSync(join(dir, "original"), join(dir, "history.db"));
          assert.equal(await restarted.scan(), true);
          assert.deepEqual(reopened.diagnostics("agy"), []);
          assert.equal(JSON.stringify(history()), before);
        }
        replace([...original, [3, 10]]);
        await restarted.scan();
        assert.deepEqual(reopened.diagnostics("agy"), []);
        assert.equal(reopened.file(key).offset, 3);
        assert.equal(reopened.byDay().get("2026-12-15").agy, 22);
        await restarted.scan();
        assert.equal(reopened.byDay().get("2026-12-15").agy, 22);
      }
    });
  }

  test("agy files use either legacy totals or stable generations, even after re-reading identical blobs", async t => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-exclusive-"));
    const db = new DatabaseSync(":memory:");
    t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
    const store = new TokenSourceStore({ db });
    const importer = new TokenSourceImporter({ store, agyDir: dir, tmpDir: dir, agyRowBatchSize: 1 });
    const legacy = agyFileKey("legacy.db");
    const name = "ghp_" + "Z".repeat(36) + ".db";
    const day = "2026-12-15";
    const edit = (file, operation) => {
      const source = new DatabaseSync(join(dir, file));
      try { operation(source); } finally { source.close(); }
    };
    const timestampBytes = pbTimestamp(day + "T11:00Z");
    const blob = buildGenBlob({ input: 7, timestampBytes });
    edit("legacy.db", source => {
      source.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)");
      source.prepare("INSERT INTO gen_metadata VALUES(1,?)").run(blob);
    });
    const first_hash = seedLegacy(store, legacy, blob);
    await importer.scan();
    const { ctx } = store.file(legacy);
    assert.equal(ctx.first_hash, first_hash);
    assert.equal(ctx.last_idx, 1);
    assert.equal(store.sessions()[0].tokens.total, 7);
    // Force a scan without changing any usage.
    utimesSync(join(dir, "legacy.db"), 1, 1);
    const daily = db.prepare("SELECT * FROM token_source_daily WHERE path=?");
    const before = daily.get(legacy);
    const apply = t.mock.method(store, "apply");
    edit(name, source => {
      source.exec("CREATE TABLE gen_metadata(idx INTEGER, data BLOB); CREATE TABLE trajectory_metadata_blob(data BLOB)");
      source.prepare("INSERT INTO trajectory_metadata_blob VALUES(?)").run(pbFieldBytes(2, pbTimestamp(day + "T12:00Z")));
      const put = source.prepare("INSERT INTO gen_metadata VALUES(?,?)");
      for (let i = 0; i < 2; i++) put.run(i, buildGenBlob({
        input: 10, timestampBytes, extraLabels: [["last_step_index", "0"], ["request_id", "stable"]],
      }));
    });
    await importer.scan();
    assert.equal(apply.mock.calls.length, 1);
    assert.equal(apply.mock.calls[0].arguments[3].reset, undefined);
    assert.deepEqual(apply.mock.calls[0].arguments[2], []);
    assert.deepEqual(store.file(legacy).ctx, ctx);
    assert.deepEqual(daily.get(legacy), before);
    assert.equal(store.byDay().get(day).agy, 27);
    assert.deepEqual(store.sessions().map(session => session.tokens.total), [20, 7]);
    const generations = db.prepare("SELECT file_id,generation_ref FROM token_source_agy_generations ORDER BY generation_ref");
    const first = generations.all();
    assert.deepEqual(first.map(row => row.file_id), [agyFileKey(name), agyFileKey(name)]);
    assert.notEqual(first[0].generation_ref, first[1].generation_ref);
    assert.equal(db.serialize().includes(Buffer.from(name.slice(0, -3))), false);
    edit("legacy.db", source => {
      source.prepare("INSERT INTO gen_metadata VALUES(2,?)").run(buildGenBlob({ output: 5, timestampBytes }));
    });
    edit(name, source => {
      source.exec("CREATE TABLE steps(idx INTEGER, metadata BLOB)");
      source.prepare("INSERT INTO steps VALUES(0,?)").run(pbFieldBytes(1, pbTimestamp(day + "T23:30Z")));
      source.prepare("UPDATE gen_metadata SET data=? WHERE rowid=1").run(buildGenBlob({
        input: 12, timestampBytes, extraLabels: [["last_step_index", "0"], ["request_id", "stable"]],
      }));
    });
    await importer.scan();
    assert.deepEqual(generations.all(), first);
    assert.deepEqual(db.prepare("SELECT path,input,output,messages FROM token_source_daily").all().map(Object.values),
      [[legacy, 7, 5, 2]]);
    assert.equal(apply.mock.calls[1].arguments[3].reset, undefined);
    assert.deepEqual(store.diagnostics("agy"), []);
    assert.equal(store.file(legacy).ctx.first_hash, first_hash);
    assert.equal(db.prepare("SELECT counted FROM token_source_sessions WHERE path=?").get(legacy).counted, 12);
    assert.equal(store.file(legacy).offset, 2);
    // Both generations keep their usage timestamps even when a later step appears.
    assert.equal(store.byDay().get(day).agy, 34);
    assert.equal(store.byDay().has("2026-12-16"), false);
    assert.equal(await importer.scan(), false);
  });

  function generationFixture(t, options = {}, db = new DatabaseSync(":memory:")) {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-reread-"));
    const file = join(dir, "conversation.db");
    t.after(() => { db.close(); rmSync(dir, { recursive: true, force: true }); });
    const store = new TokenSourceStore({ db });
    const importer = new TokenSourceImporter({ store, agyDir: dir, tmpDir: dir, ...options });
    let modified = 1800000000;
    const edit = async (operation, replace = false) => {
      if (replace) rmSync(file);
      const source = new DatabaseSync(file);
      try { operation(source); } finally { source.close(); }
      utimesSync(file, modified, modified++);
      await importer.scan();
    };
    const scan = (records, replace = false) => edit(source => {
      source.exec("CREATE TABLE IF NOT EXISTS gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)");
      const put = source.prepare("INSERT OR REPLACE INTO gen_metadata VALUES(?,?)");
      for (const [index, record] of records.entries()) put.run(index, buildGenBlob(record));
    }, replace);
    return { db, store, scan, edit, importer };
  }

  test("agy resolves identity and usage from the named step or nearest earlier timestamp", async t => {
    const { db, store, edit, importer } = generationFixture(t);
    const exact = "2026-12-18T23:27:45.523Z";
    const earlier = "2026-12-18T21:15:00.000Z";
    const blob = step => pbFieldBytes(1, pbConcat(
      pbFieldBytes(4, pbConcat(
        pbFieldVarint(1, 11), pbFieldVarint(2, 22), pbFieldVarint(3, 33), pbFieldVarint(6, 44),
        pbFieldBytes(8, pbConcat(pbFieldStr(1, "sessionID"), pbFieldStr(2, "fixture"))),
        pbFieldVarint(9, 55), pbFieldVarint(10, 66))),
      pbFieldStr(19, "gemini-4-neon"), pbFieldStr(21, "Display name"),
      pbLabel("model_enum", "MODEL_PLACEHOLDER_1"), pbLabel("request_id", "req-" + step),
      pbLabel("cascade_id", "cascade"), pbLabel("root_cascade_id", "root"),
      pbLabel("trajectory_id", "trajectory"), pbLabel("last_step_index", String(step))));
    await edit(source => {
      source.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY, metadata BLOB)");
      const put = source.prepare("INSERT INTO steps VALUES(?,?)");
      put.run(0, pbFieldBytes(1, pbTimestamp("2026-12-17T10:00Z")));
      put.run(1, pbFieldBytes(1, pbTimestamp(earlier)));
      put.run(2, pbFieldStr(1, "invalid"));
      put.run(4, pbFieldBytes(1, pbTimestamp(exact)));
      source.prepare("INSERT INTO gen_metadata VALUES(0,?),(1,?)").run(blob(4), blob(3));
    });
    // Simulate an unchanged file cached by the previous reader.
    db.exec("UPDATE token_source_files SET ctx=json_remove(ctx,'$.step_times')");
    assert.equal(await importer.scan(), true);
    assert.equal(await importer.scan(), false);
    assert.deepEqual(store.diagnostics("agy"), []);
    const rows = db.prepare("SELECT * FROM agy_generations ORDER BY generated_at").all();
    assert.deepEqual(rows.map(r => [r.day, r.generated_at]), [["2026-12-18", earlier], ["2026-12-19", exact]]);
    for (const [i, row] of rows.entries()) {
      assert.equal(row.model, "gemini-4-neon");
      assert.deepEqual([row.input, row.cached, row.output, row.agy_f6, row.agy_f9, row.agy_f10], [11, 22, 33, 44, 55, 66]);
      assert.ok(row.generation_ref);
      assert.deepEqual([row.request_ref, row.step_ref],
        agyGenerationKeys({ request_id: "req-" + (3 + i), cascade_id: "cascade", step: 3 + i }));
    }
  });

  test("agy moves one generation to its own step day when the fallback time is replaced", async t => {
    const { db, store, edit } = generationFixture(t);
    const earlier = "2026-12-18T12:00:00.000Z";
    const exact = "2026-12-19T12:00:00.000Z";
    await edit(source => {
      source.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB); CREATE TABLE steps(idx INTEGER PRIMARY KEY, metadata BLOB)");
      source.prepare("INSERT INTO steps VALUES(1,?),(2,NULL)").run(pbFieldBytes(1, pbTimestamp(earlier)));
      source.prepare("INSERT INTO gen_metadata VALUES(0,?)").run(buildGenBlob({
        input: 10, output: 5, extraLabels: [["last_step_index", "2"], ["request_id", "request"]],
      }));
    });
    const rows = db.prepare("SELECT generation_ref,day,generated_at FROM agy_generations");
    const ref = rows.get().generation_ref;
    assert.deepEqual(rows.all().map(Object.values), [[ref, "2026-12-18", earlier]]);
    assert.equal(store.byDay().get("2026-12-18").agy, 15);
    await edit(source => {
      source.prepare("UPDATE steps SET metadata=? WHERE idx=2").run(pbFieldBytes(1, pbTimestamp(exact)));
    });
    assert.deepEqual(rows.all().map(Object.values), [[ref, "2026-12-19", exact]]);
    assert.equal(store.byDay().has("2026-12-18"), false);
    assert.equal(store.byDay().get("2026-12-19").agy, 15);
    assert.deepEqual(db.prepare("SELECT counted,messages FROM token_source_activity").all().map(Object.values), [[15, 1]]);
  });

  for (const mode of ["legacy", "generation"]) {
    test(`agy ${mode} partial updates preserve omitted counters in daily and session totals`, async t => {
      const { db, store, edit } = generationFixture(t);
      const identity = { timestampBytes: pbTimestamp("2026-12-15T11:00Z"), extraLabels: [["request_id", "same"]] };
      const first = buildGenBlob({ ...identity, input: 100, output: 50, cached: 8, f6: 4, f9: 2, f10: 1 });
      if (mode === "legacy") seedLegacy(store, agyFileKey("conversation.db"), first);
      await edit(source => {
        source.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)");
        source.prepare("INSERT INTO gen_metadata VALUES(1,?)").run(first);
      });
      const update = counters => edit(source => {
        source.prepare("UPDATE gen_metadata SET data=? WHERE idx=1").run(buildGenBlob({ ...identity, ...counters }));
      });
      const daily = db.prepare("SELECT input,output,counted,messages,cache_read,cache_read_reported,cache_read_daily,agy_f6,agy_f9,agy_f10 FROM token_source_usage");
      const activity = db.prepare("SELECT input,output,counted,messages,cache_read,cache_read_reported FROM token_source_activity");
      await update({ output: 70 });
      assert.deepEqual(daily.all().map(Object.values), [[100, 70, 170, 1, 8, 1, 8, 4, 2, 1]]);
      assert.deepEqual(activity.all().map(Object.values), [[100, 70, 170, 1, 8, 1]]);
      await update({ input: 0, cached: 0 });
      assert.deepEqual(daily.all().map(Object.values), [[100, 70, 170, 1, 8, 1, 8, 4, 2, 1]]);
      assert.deepEqual(activity.all().map(Object.values), [[100, 70, 170, 1, 8, 1]]);
    });
  }

  test("agy freezes the legacy first contribution after duplicate removal", async t => {
    const { store, edit } = generationFixture(t);
    const key = agyFileKey("conversation.db");
    const blob = (input, request = "same") => buildGenBlob({
      input, timestampBytes: pbTimestamp("2026-12-15T11:00Z"), extraLabels: [["request_id", request]],
    });
    seedLegacy(store, key, blob(10));
    await edit(source => {
      source.exec("CREATE TABLE gen_metadata(idx INTEGER, data BLOB)");
      source.prepare("INSERT INTO gen_metadata VALUES(1,?)").run(blob(10));
    });
    await edit(source => source.prepare("UPDATE gen_metadata SET data=?").run(blob(50, "other")));
    assert.equal(store.sessionTotals(key).input, 10);
    await edit(source => source.prepare("INSERT INTO gen_metadata VALUES(1,?)").run(blob(90)));
    await edit(source => source.exec("DELETE FROM gen_metadata WHERE rowid=1"));
    assert.equal(store.sessionTotals(key).input, 10);
    assert.equal(store.byDay().get("2026-12-15").agy, 10);
    assert.equal(store.diagnostics("agy")[0].reason, "legacy_source_changed");
  });

  test("agy updates the first legacy generation and imports subsequent usage once", async t => {
    const { store, edit } = generationFixture(t);
    const key = agyFileKey("conversation.db");
    const identity = { timestampBytes: pbTimestamp("2026-12-15T11:00Z"), extraLabels: [["request_id", "same"]] };
    const first = buildGenBlob({ input: 7, ...identity });
    seedLegacy(store, key, first);
    await edit(source => {
      source.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)");
      source.prepare("INSERT INTO gen_metadata VALUES(1,?)").run(first);
    });
    await edit(source => {
      source.prepare("UPDATE gen_metadata SET data=? WHERE idx=1").run(buildGenBlob({ input: 9, ...identity }));
      source.exec("CREATE TABLE steps(idx INTEGER PRIMARY KEY, metadata BLOB)");
      source.prepare("INSERT INTO steps VALUES(0,?)").run(pbFieldBytes(1, identity.timestampBytes));
      source.prepare("INSERT INTO gen_metadata VALUES(2,?)").run(buildGenBlob({ output: 5, extraLabels: [["last_step_index", "0"]] }));
    });
    await edit(() => {});
    assert.equal(store.byDay().get("2026-12-15").agy, 14);
    assert.deepEqual(store.sessionTotals(key), {
      input: 9, output: 5, cache_read: 0, cache_read_reported: 0, counted: 14, messages: 2,
    });
    assert.equal(store.file(key).offset, 2);
    assert.deepEqual(store.diagnostics("agy"), []);
  });

  for (const operation of ["REPLACE", "VACUUM"]) {
    test(`agy keeps generation totals after ${operation} reassigns rowids`, async t => {
      const { db, store, edit } = generationFixture(t, { agyRowBatchSize: 1 });
      const inputs = operation === "REPLACE" ? [10, 20] : [10, 11, 12];
      const blobs = inputs.map((input, i) => buildGenBlob({
        input, timestampBytes: pbTimestamp(`2026-12-15T11:0${i}Z`),
      }));
      await edit(source => {
        source.exec(`CREATE TABLE gen_metadata(idx INTEGER ${operation === "REPLACE" ? "UNIQUE" : ""}, data BLOB)`);
        const put = source.prepare("INSERT INTO gen_metadata VALUES(?,?)");
        blobs.forEach((blob, i) => put.run(i, blob));
      });
      const expected = inputs.reduce((sum, input) => sum + input);
      assert.equal(store.byDay().get("2026-12-15").agy, expected);
      await edit(source => {
        if (operation === "REPLACE") source.prepare("INSERT OR REPLACE INTO gen_metadata VALUES(0,?)").run(blobs[0]);
        else source.exec("DELETE FROM gen_metadata WHERE idx=0; VACUUM");
      });
      assert.equal(db.prepare("SELECT count(*) n FROM agy_generations").get().n, inputs.length);
      assert.equal(store.byDay().get("2026-12-15").agy, expected);
      assert.deepEqual(store.diagnostics("agy"), []);
    });
  }

  for (const kind of ["oversized", "NULL", "TEXT", "unmarked"]) {
    test(`agy appends after a legacy ${kind} first row`, async t => {
      const { store, edit } = generationFixture(t, { maxAgyBlobBytes: 200 });
      const key = agyFileKey("conversation.db");
      const timestampBytes = pbTimestamp("2026-12-15T11:00Z");
      const blob = buildGenBlob({ input: 7, timestampBytes });
      const first = { oversized: Buffer.alloc(400), NULL: null, TEXT: "text", unmarked: blob }[kind];
      const ctx = { last_idx: 1 };
      if (kind !== "unmarked") {
        ctx.first_idx = 1;
        ctx.first_hash = createHash("sha256").update(`unbounded:${Buffer.isBuffer(first) ? first.length : -1}`).digest("hex");
      }
      store.apply(key, { size: 1, mtime_ms: 1, offset: 1, ctx }, [parseAgyGeneration(blob).row]);
      await edit(source => {
        source.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)");
        source.prepare("INSERT INTO gen_metadata VALUES(1,?),(2,?)").run(first, buildGenBlob({ output: 5, timestampBytes }));
      });
      await edit(() => {});
      assert.equal(store.file(key).offset, 2);
      assert.equal(store.byDay().get("2026-12-15").agy, 12);
      assert.deepEqual(store.diagnostics("agy"), []);
    });
  }

  test("agy rejects a legacy append exceeding the combined daily limit", async t => {
    const { store, scan } = generationFixture(t);
    const timestampBytes = pbTimestamp("2026-12-15T11:00Z");
    const key = agyFileKey("legacy.db");
    seedLegacy(store, key, buildGenBlob({ input: 7, timestampBytes }));
    await scan([{ input: Number.MAX_SAFE_INTEGER - 7, timestampBytes }]);
    store.apply(key, { size: 2, mtime_ms: 2, offset: 2, ctx: { last_idx: 2 } },
      [parseAgyGeneration(buildGenBlob({ output: 1, timestampBytes })).row]);
    assert.equal(store.byDay().get("2026-12-15").agy, Number.MAX_SAFE_INTEGER);
    assert.equal(store.dayAgentTotal("2026-12-15", "agy", key).counted, Number.MAX_SAFE_INTEGER - 7);
  });

  test("agy ignores the old generation table and refreshes stale views", async t => {
    const db = new DatabaseSync(":memory:");
    db.exec(`CREATE TABLE token_source_agy_generation(
      file_id TEXT NOT NULL, generation_ref TEXT NOT NULL, day TEXT NOT NULL, model TEXT NOT NULL,
      input INTEGER NOT NULL, output INTEGER NOT NULL, cached INTEGER, updated_at TEXT NOT NULL,
      generated_at TEXT NOT NULL, session_id TEXT NOT NULL, request_ref TEXT, step_ref TEXT,
      agy_f6 INTEGER NOT NULL, agy_f9 INTEGER NOT NULL, agy_f10 INTEGER NOT NULL, PRIMARY KEY(file_id,generation_ref));
      CREATE INDEX agy_day_model ON token_source_agy_generation(day,model);
      CREATE VIEW agy_generations AS SELECT * FROM token_source_agy_generation;
      CREATE VIEW agy_combined AS SELECT 0 AS stale;
      CREATE VIEW token_source_usage AS SELECT 0 AS stale;
      CREATE VIEW token_source_activity AS SELECT 0 AS stale;`);
    db.prepare(`INSERT INTO token_source_agy_generation VALUES
      (?,'oldref','2026-12-15','unknown',10,0,NULL,'t','2026-12-15T11:00:00.000Z','s',NULL,NULL,0,0,0)`)
      .run(agyFileKey("conversation.db"));
    const oldRows = () => db.prepare("SELECT * FROM token_source_agy_generation").all();
    const before = oldRows();
    const { store, scan } = generationFixture(t, {}, db);
    assert.equal(store.byDay().has("2026-12-15"), false);
    await scan([{ input: 10, timestampBytes: pbTimestamp("2026-12-15T11:00Z") }]);
    assert.deepEqual(oldRows(), before);
    assert.equal(store.byDay().get("2026-12-15").agy, 10);
    assert.equal(db.prepare("SELECT counted FROM token_source_activity").get().counted, 10);
    assert.equal(db.prepare("SELECT counted FROM agy_combined").get().counted, 10);
  });

  test("agy keeps keys when idx stops being an INTEGER PRIMARY KEY", async t => {
    const { store, scan, edit } = generationFixture(t);
    await scan([10, 20].map((input, i) => ({ input, timestampBytes: pbTimestamp(`2026-12-15T11:0${i}Z`) })));
    assert.equal(store.byDay().get("2026-12-15").agy, 30);
    await edit(source => source.exec(`
      ALTER TABLE gen_metadata RENAME TO original;
      CREATE TABLE gen_metadata(idx INTEGER, data BLOB);
      INSERT INTO gen_metadata SELECT idx,data FROM original;
      DROP TABLE original;`));
    assert.equal(store.byDay().get("2026-12-15").agy, 30);
    assert.deepEqual(store.diagnostics("agy"), []);
  });

  for (const sameTime of [false, true]) {
    test(sameTime
      ? "agy skips both ambiguous rows and imports the survivor once"
      : "agy treats duplicate indices with different times as ambiguous", async t => {
      const { db, store, edit } = generationFixture(t, { agyRowBatchSize: 1 });
      await edit(source => {
        source.exec("CREATE TABLE gen_metadata(idx INTEGER, data BLOB)");
        source.prepare("INSERT INTO gen_metadata VALUES(0,?),(0,?)").run(
          buildGenBlob({ input: 10, timestampBytes: pbTimestamp("2026-12-15T11:00Z") }),
          buildGenBlob({ input: 30, timestampBytes: pbTimestamp(sameTime ? "2026-12-15T11:00Z" : "2026-12-15T11:01Z") }));
      });
      const inputs = () => db.prepare("SELECT input FROM agy_generations ORDER BY input").all().map(row => row.input);
      const diagnostics = () => store.diagnostics("agy").map(({ reason, count }) => [reason, count]);
      const checkAmbiguity = () => {
        assert.deepEqual(inputs(), []);
        assert.deepEqual(diagnostics(), [["ambiguous_identity", 2]]);
      };
      checkAmbiguity();
      await edit(() => {});
      checkAmbiguity();
      await edit(source => source.exec("DELETE FROM gen_metadata WHERE rowid=1"));
      assert.deepEqual(inputs(), [30]);
      assert.deepEqual(diagnostics(), []);
      await edit(() => {});
      assert.deepEqual(inputs(), [30]);
      assert.equal(store.byDay().get("2026-12-15").agy, 30);
      if (sameTime) {
        const stored = db.prepare("SELECT * FROM agy_generations");
        const before = stored.all();
        await edit(source => {
          source.prepare("INSERT INTO gen_metadata VALUES(0,?)").run(
            buildGenBlob({ input: 90, timestampBytes: pbTimestamp("2026-12-15T11:00Z") }));
        });
        assert.deepEqual(stored.all(), before);
        assert.deepEqual(diagnostics(), [["ambiguous_identity", 2]]);
      }
    });
  }

  test("agy updates a stored request despite a rejected duplicate", async t => {
    const { db, store, edit } = generationFixture(t, { agyRowBatchSize: 1 });
    const blob = input => buildGenBlob({
      input, timestampBytes: pbTimestamp("2026-12-15T11:00Z"), extraLabels: [["request_id", "same"]],
    });
    await edit(source => {
      source.exec("CREATE TABLE gen_metadata(idx INTEGER, data BLOB)");
      source.prepare("INSERT INTO gen_metadata VALUES(0,?)").run(blob(10));
    });
    const stored = db.prepare("SELECT * FROM agy_generations");
    const original = { ...stored.get() };
    original.input = 90;
    delete original.updated_at;
    await edit(source => {
      source.exec("UPDATE gen_metadata SET data=NULL");
      source.prepare("INSERT INTO gen_metadata VALUES(0,?)").run(blob(90));
    });
    const readings = () => stored.all().map(({ updated_at, ...row }) => row);
    assert.deepEqual(readings(), [original]);
    await edit(source => source.exec("DELETE FROM gen_metadata WHERE data IS NULL"));
    assert.deepEqual(readings(), [original]);
    assert.deepEqual(store.diagnostics("agy"), []);
  });

  test("agy keeps distinct stable keys across duplicate batches and ignores index-only interference", async t => {
    const { db, store, edit } = generationFixture(t, { agyRowBatchSize: 1 });
    const blob = (input, extraLabels) => buildGenBlob({
      input, timestampBytes: pbTimestamp("2026-12-15T11:00Z"), extraLabels,
    });
    const request = [["request_id", "first"]];
    const trajectory = [["trajectory_id", "second"], ["last_step_index", "0"]];
    const inputs = () => db.prepare("SELECT input FROM agy_generations ORDER BY input").all().map(row => row.input);
    await edit(source => {
      source.exec("CREATE TABLE gen_metadata(idx INTEGER, data BLOB)");
      source.prepare("INSERT INTO gen_metadata VALUES(0,?),(0,?),(0,?)").run(
        blob(10, request), blob(90, []), blob(20, trajectory));
    });
    assert.deepEqual(inputs(), [10, 20]);
    assert.deepEqual(store.diagnostics("agy").map(d => [d.reason, d.count]), [["ambiguous_identity", 1]]);
    await edit(source => source.exec("DELETE FROM gen_metadata WHERE rowid<>2"));
    assert.deepEqual(inputs(), [10, 20]);
    await edit(source => source.prepare("UPDATE gen_metadata SET data=?").run(blob(25, trajectory)));
    assert.deepEqual(inputs(), [10, 25]);
  });

  test("agy skips rows inserted below the legacy first index and appends newer usage", async t => {
    const { store, edit } = generationFixture(t);
    const key = agyFileKey("conversation.db");
    const timestampBytes = pbTimestamp("2026-12-15T11:00Z");
    const first = buildGenBlob({ input: 7, timestampBytes });
    seedLegacy(store, key, first);
    await edit(source => {
      source.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)");
      source.prepare("INSERT INTO gen_metadata VALUES(0,?),(1,?),(2,?)").run(
        buildGenBlob({ input: 3, timestampBytes }), first, buildGenBlob({ output: 5, timestampBytes }));
    });
    assert.equal(store.file(key).offset, 2);
    assert.equal(store.byDay().get("2026-12-15").agy, 12);
    const diagnostics = () => store.diagnostics("agy").map(({ reason, count }) => [reason, count]);
    assert.deepEqual(diagnostics(), [["legacy_skipped_rows", 1]]);
    await edit(() => {});
    assert.deepEqual(diagnostics(), [["legacy_skipped_rows", 1]]);
    await edit(source => source.exec("DELETE FROM gen_metadata WHERE idx=0"));
    assert.equal(store.byDay().get("2026-12-15").agy, 12);
    assert.deepEqual(store.diagnostics("agy"), []);
  });

  for (const [label, extraLabels] of [
    ["request", [["request_id", "shared"]]],
    ["scoped step", [["cascade_id", "shared"], ["last_step_index", "2"]]],
  ]) {
    test(`agy counts both rows sharing a ${label} reference`, async t => {
      const { db, store, scan } = generationFixture(t);
      const timestampBytes = pbTimestamp("2026-12-15T12:00Z");
      await scan([10, 20].map(input => ({ input, timestampBytes, extraLabels })));
      assert.equal(db.prepare("SELECT count(*) AS n FROM agy_generations").get().n, 2);
      assert.equal(store.byDay().get("2026-12-15").agy, 30);
    });
  }

  test("agy revisits cached index-only readings and keeps each counter maximum", async t => {
    const { db, scan, importer } = generationFixture(t);
    const record = { input: 20, output: 9, timestampBytes: pbTimestamp("2026-12-15T12:00Z") };
    await scan([record]);
    await scan([{ ...record, input: 25, output: 4 }]);
    const rows = db.prepare("SELECT input,output FROM agy_generations");
    assert.deepEqual(rows.all().map(Object.values), [[25, 9]]);
    db.exec(`UPDATE token_source_agy_generations SET input=20, ambiguous=1;
      UPDATE token_source_files SET ctx=json_set(ctx,'$.stable_keys',json('true'))`);
    assert.equal(await importer.scan(), true);
    assert.deepEqual(rows.all().map(Object.values), [[25, 9]]);
    assert.equal(await importer.scan(), false);
  });

  test("agy does not update or adopt a bare index from a different inode on later scans", async t => {
    const { db, scan } = generationFixture(t);
    const record = { input: 20, timestampBytes: pbTimestamp("2026-12-15T12:00Z") };
    await scan([record]);
    db.exec("UPDATE token_source_files SET ctx=json_set(ctx,'$.ino',-1)");
    await scan([{ ...record, input: 25 }]);
    await scan([{ ...record, input: 30, extraLabels: [["request_id", "new"]] }]);
    assert.deepEqual(db.prepare("SELECT input FROM agy_generations ORDER BY input").all().map(row => row.input), [20, 30]);
  });

  test("agy adopts a request in place and keeps updating the keyed generation", async t => {
    const { db, scan } = generationFixture(t);
    const record = { input: 20, output: 9, timestampBytes: pbTimestamp("2026-12-15T12:00Z") };
    const keyed = { ...record, input: 25, output: 4, extraLabels: [["request_id", "added"]] };
    const rows = db.prepare("SELECT request_ref,input,output FROM agy_generations");
    const [ref] = agyGenerationKeys({ request_id: "added" });
    await scan([record]);
    await scan([keyed]);
    assert.deepEqual(rows.all().map(Object.values), [[ref, 25, 9]]);
    await scan([{ ...keyed, output: 11 }]);
    assert.deepEqual(rows.all().map(Object.values), [[ref, 25, 11]]);
  });

  test("agy updates an existing request elsewhere without adopting it at the bare index", async t => {
    const { db, scan } = generationFixture(t);
    const record = { input: 20, timestampBytes: pbTimestamp("2026-12-15T12:00Z") };
    const keyed = { ...record, input: 10, extraLabels: [["request_id", "existing"]] };
    await scan([record, keyed]);
    const bare = db.prepare("SELECT * FROM agy_generations WHERE request_ref IS NULL");
    const before = bare.all();
    await scan([{ ...keyed, input: 25 }]);
    assert.deepEqual(bare.all(), before);
    assert.deepEqual(db.prepare("SELECT input FROM agy_generations ORDER BY input").all().map(row => row.input), [20, 25]);
  });

  test("agy partial re-reads preserve known model and both matching references", async t => {
    const { db, scan } = generationFixture(t);
    const record = { input: 10, timestampBytes: pbTimestamp("2026-12-15T12:00Z") };
    const metadata = db.prepare("SELECT model,request_ref,step_ref,session_id,day,generated_at FROM agy_generations");
    await scan([{ ...record, model: "gemini-2.5-pro",
      extraLabels: [["request_id", "request"], ["cascade_id", "cascade"], ["last_step_index", "2"]] }]);
    const known = metadata.get();
    assert.equal(known.model, "gemini-2.5-pro");
    assert.ok(known.request_ref && known.step_ref);
    await scan([{ ...record, output: 80, extraLabels: [["request_id", "other"], ["request_id", "request"]] }]);
    assert.equal(db.prepare("SELECT output FROM agy_generations").get().output, null);
    await scan([{ ...record, output: 90 }]);
    assert.equal(db.prepare("SELECT output FROM agy_generations").get().output, null);
    assert.deepEqual(metadata.get(), known);
    await scan([{ ...record, output: 9, extraLabels: [["request_id", "request"]] }]);
    assert.equal(db.prepare("SELECT output FROM agy_generations").get().output, 9);
    assert.deepEqual(metadata.get(), known);
  });

  test("agy re-reads only increase counters for a matching request", async t => {
    const { db, scan } = generationFixture(t);
    const identity = { timestampBytes: pbTimestamp("2026-12-15T12:00Z"), extraLabels: [["request_id", "same"]] };
    const full = { ...identity, input: 10, output: 20, cached: 30, f6: 40, f9: 50, f10: 60 };
    const counters = db.prepare("SELECT input,output,cached,agy_f6,agy_f9,agy_f10 FROM agy_generations ORDER BY generated_at");
    await scan([full]);
    const first = counters.all();
    assert.deepEqual(first.map(Object.values), [[10, 20, 30, 40, 50, 60]]);
    await scan([{ ...identity, output: 0, f6: 1 }]);
    assert.deepEqual(counters.all().map(Object.values), [[10, 20, 30, 40, 50, 60]]);
    await scan([{ ...identity, input: 11, output: 21, cached: 31, f6: 41, f9: 51, f10: 61 }]);
    assert.deepEqual(counters.all().map(Object.values), [[11, 21, 31, 41, 51, 61]]);
  });

  test("agy replacement preserves distinct requests at the same index and skips rows without a timestamp", async t => {
    const { db, store, scan } = generationFixture(t);
    const timestampBytes = pbTimestamp("2026-12-15T12:00Z");
    await scan([{ timestampBytes, input: 10, extraLabels: [["request_id", "first"]] }]);
    const next = { timestampBytes, input: 20, extraLabels: [["request_id", "second"]] };
    await scan([next], true);
    assert.equal(store.byDay().get("2026-12-15").agy, 30);
    await scan([next, { input: 90, extraLabels: [["request_id", "missing-time"]] }]);
    const rows = db.prepare("SELECT input FROM agy_generations ORDER BY input").all();
    assert.deepEqual(rows.map(row => row.input), [10, 20]);
    assert.equal(store.byDay().get("2026-12-15").agy, 30);
    assert.equal(store.diagnostics("agy").find(d => d.reason === "missing_identity").count, 1);
    await scan([{ timestampBytes, output: 5, extraLabels: [["request_id", "first"]] }], true);
    assert.deepEqual(db.prepare("SELECT input,output FROM agy_generations ORDER BY input").all().map(Object.values),
      [[10, 5], [20, null]]);
  });

  test("agy revisits a stale trajectory once after upgrading from index locks", async t => {
    const { db, scan, importer } = generationFixture(t);
    await scan([{ input: 25, timestampBytes: pbTimestamp("2026-12-15T12:00Z"),
      extraLabels: [["trajectory_id", "same"], ["last_step_index", "0"]] }]);
    db.exec(`UPDATE token_source_agy_generations SET input=20, ambiguous=1;
      UPDATE token_source_files SET ctx=json_remove(ctx,'$.stable_keys')`);
    assert.equal(await importer.scan(), true);
    assert.deepEqual(db.prepare("SELECT input FROM agy_generations").all().map(row => row.input), [25]);
    assert.equal(await importer.scan(), false);
  });

  test("agy distinguishes trajectories and last steps at a reused index without a request ID", async t => {
    const { db, scan } = generationFixture(t);
    const record = (trajectory, step, input) => ({
      timestampBytes: pbTimestamp("2026-12-15T12:00Z"), input,
      extraLabels: [["trajectory_id", trajectory], ["last_step_index", step]],
    });
    await scan([record("a", "0", 10)]);
    await scan([record("b", "0", 20)], true);
    await scan([record("b", "1", 30)], true);
    await scan([{ ...record("b", "0", 25), output: 9, cached: 3, f6: 4, f9: 5, f10: 6 }]);
    assert.deepEqual(db.prepare("SELECT input FROM agy_generations ORDER BY input").all().map(row => row.input), [10, 25, 30]);
    await scan([{ ...record("b", "0", 5), timestampBytes: pbTimestamp("2026-12-16T12:00Z"),
      output: 10, cached: 2, f6: 7, f10: 0 }], true);
    assert.deepEqual(db.prepare("SELECT input,output,cached,agy_f6,agy_f9,agy_f10 FROM agy_generations WHERE day='2026-12-16'")
      .all().map(Object.values), [[25, 10, 3, 7, 5, 6]]);
  });

  test("agy counts rows sharing a generation ID and diagnoses unsafe SQL sums without integer overflow", async t => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-large-"));
    const db = new DatabaseSync(":memory:");
    const source = new DatabaseSync(join(dir, "large.db"));
    t.after(() => { source.close(); db.close(); rmSync(dir, { recursive: true, force: true }); });
    const store = new TokenSourceStore({ db });
    const importer = new TokenSourceImporter({ store, agyDir: dir, tmpDir: dir });
    source.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB)");
    const put = source.prepare("INSERT INTO gen_metadata VALUES(?,?)");
    const timestampBytes = pbTimestamp("2026-12-15T12:00Z");
    for (const [i, input] of [1, 1_000_000_000_000].entries()) {
      put.run(i, buildGenBlob({ input, timestampBytes, extraLabels: [["generation_id", "private-generation"]] }));
    }
    await importer.scan();
    assert.equal(store.rows()[0].counted, 1_000_000_000_001);
    assert.equal(db.serialize().includes(Buffer.from("private-generation")), false);
    const huge = buildGenBlob({ input: Number.MAX_SAFE_INTEGER, f6: Number.MAX_SAFE_INTEGER, timestampBytes });
    for (let i = 2; i < 1030; i++) put.run(i, huge);
    await importer.scan();
    assert.equal(store.usageDayAgentTotal("2026-12-15", "agy"), null);
    assert.equal(store.dailyUsage().size, 0);
    assert.deepEqual(store.rows(), []);
    assert.deepEqual(store.agyExtras(), []);
    assert.deepEqual(store.sessions(), []);
    assert.equal(store.diagnostics("agy").find(d => d.reason === "invalid_counter").count, 2);
  });

  test("imports SQLite conversations including WAL rows, stays idempotent, re-reads replaced files and counts truncated blobs", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-"));
    let convDb = null;
    try {
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });
      const convPath = join(agyDir, "11111111-2222-3333-4444-555555555555.db");

      const gen1 = buildGenBlob({
        input: 1532,
        cached: 18284,
        output: 1016,
        f6: 24,
        f9: 603,
        f10: 413,
        timestampBytes: Buffer.from("2026-12-15T10:00:00.00Z", "utf8"),
        model: "gemini-2.5-pro",
      });
      const gen2 = buildGenBlob({
        input: 500,
        cached: 1000,
        output: 200,
        f6: 5,
        f9: 6,
        f10: 7,
        timestampBytes: pbTimestamp("2026-12-15T11:00:00.000Z"),
        model: "gemini-2.5-pro",
      });
      const truncated = gen1.subarray(0, 6);

      // Generation 1 is checkpointed into the main .db; generation 2 and the truncated blob stay in the -wal file.
      convDb = new DatabaseSync(convPath);
      convDb.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
      convDb.exec("CREATE TABLE trajectory_meta(trajectory_id TEXT, cascade_id TEXT, trajectory_type TEXT, source TEXT)");
      convDb.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const insert = convDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)");
      insert.run(1, gen1, gen1.length);
      convDb.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      insert.run(2, gen2, gen2.length);
      insert.run(3, truncated, truncated.length);
      assert.ok(statSync(`${convPath}-wal`).size > 0, "generation 2 and truncated blob reside in -wal");

      const filesBefore = readdirSync(agyDir).sort();
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT });
      const importer = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, agyDir, tmpDir: tmpWork });

      assert.equal(await importer.scan(), true);
      assert.deepEqual(readdirSync(agyDir).sort(), filesBefore, "no files created next to source DB");
      assert.deepEqual(readdirSync(tmpWork), [], "private temp copy removed after scan");
      assert.deepEqual(store.dailyUsage().get("2026-12-15").agy, { counted: 3248, cached: 19284 });
      assert.equal(store.byDay().get("2026-12-15").agy, 3248);
      assert.deepEqual(store.agyExtras().map((r) => ({ ...r })), [
        { day: "2026-12-15", model: "gemini-2.5-pro", agy_f6: 29, agy_f9: 609, agy_f10: 420 },
      ]);
      assert.equal(store.unreadableCount("agy"), 1);
      const convKey = agyFileKey("11111111-2222-3333-4444-555555555555.db");
      assert.match(convKey, /^agy:[a-f0-9]{24}$/);
      assert.equal(store.file("agy:11111111-2222-3333-4444-555555555555.db"), null);
      assert.equal(store.file(convKey).offset, 3);
      assert.equal(db.serialize().includes(Buffer.from("11111111-2222-3333-4444-555555555555")), false, "raw UUID filename must never persist in SQLite");

      // Re-running imports nothing twice.
      assert.equal(await importer.scan(), false);
      assert.deepEqual(store.dailyUsage().get("2026-12-15").agy, { counted: 3248, cached: 19284 });
      assert.equal(store.unreadableCount("agy"), 1);

      // Daily series includes agy counted and cached alongside Claude and Codex.
      const history = { report: () => ({ first_day: "2026-12-15", last_day: "2026-12-15" }), dailyRows: () => [] };
      const series = historyDailySeries(history, null, new Date("2026-12-15T12:00:00Z"), store.dailyUsage(), false);
      assert.equal(series.log[0].tokens.agy, 3248);
      assert.equal(series.log[0].cached.agy, 19284);

      // A half-written or unreadable DB file is skipped without failing the pass.
      const halfPath = join(agyDir, "22222222-2222-3333-4444-555555555555.db");
      writeFileSync(halfPath, "half-written-sqlite-bytes");
      await importer.scan();
      assert.equal(store.file(agyFileKey("22222222-2222-3333-4444-555555555555.db")), null);
      assert.equal(db.serialize().includes(Buffer.from("22222222-2222-3333-4444-555555555555")), false, "failed DB raw UUID must never persist in SQLite");
      assert.deepEqual(readdirSync(tmpWork), []);

      // Row 1 changes time and counters. Keep its omitted cache and the other generation.
      convDb.close();
      convDb = null;
      rmSync(convPath, { force: true });
      rmSync(`${convPath}-wal`, { force: true });
      rmSync(`${convPath}-shm`, { force: true });
      const replacement = buildGenBlob({
        input: 100,
        output: 50,
        timestampBytes: Buffer.from("2026-12-15T12:00:00.00Z", "utf8"),
        model: "MODEL_UNKNOWN_TEST",
      });
      convDb = new DatabaseSync(convPath);
      convDb.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      convDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)").run(1, replacement, replacement.length);
      convDb.close();
      convDb = null;

      assert.equal(await importer.scan(), true);
      assert.deepEqual(store.dailyUsage().get("2026-12-15").agy, { counted: 3248, cached: 19284 });
      assert.equal(store.unreadableCount("agy"), 0);
      assert.equal(store.file(convKey).offset, 1);
    } finally {
      try { convDb?.close(); } catch { /* ignore */ }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("source availability reports not connected when absent or empty, and keeps imported days as not connected now", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-avail-"));
    try {
      const missingDir = join(dir, "does-not-exist");
      const emptyDir = join(dir, "empty-conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(emptyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT });

      // 1) Missing folder, no previously imported data.
      const missingImporter = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, agyDir: missingDir, tmpDir: tmpWork });
      await missingImporter.scan();
      assert.deepEqual(store.agyState(), {
        connected: false,
        has_imported: false,
        state: "not connected",
        status: "not connected",
      });
      const history = {
        report: () => ({ first_day: "2026-12-15", last_day: "2026-12-16" }),
        dailyRows: () => [
          { day: "2026-12-15", agent: "claude", counted: 500, missing: 0, client_prompts: 1 },
          { day: "2026-12-16", agent: "claude", counted: 600, missing: 0, client_prompts: 1 },
        ],
      };
      const absentSeries = historyDailySeries(history, null, new Date("2026-12-16T12:00:00Z"), store.dailyUsage(), false, { agySource: store.agyState() });
      assert.deepEqual(absentSeries.sources.agy, store.agyState());
      assert.equal(absentSeries.log[0].tokens.agy, null);
      assert.equal(absentSeries.log[1].tokens.agy, null);

      // 2) Empty folder, still not connected.
      const emptyImporter = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, agyDir: emptyDir, tmpDir: tmpWork });
      await emptyImporter.scan();
      assert.equal(store.agyState().status, "not connected");

      // 3) Connect with one DB, import day 1, then remove the DB -> "not connected now" while imported day stays.
      const convPath = join(emptyDir, "aaaa1111-bbbb-cccc-dddd-eeeeeeeeeeee.db");
      const convDb = new DatabaseSync(convPath);
      convDb.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const blob = buildGenBlob({
        input: 300,
        cached: 1200,
        output: 100,
        timestampBytes: Buffer.from("2026-12-15T10:00:00.00Z", "utf8"),
        model: "gemini-2.5-pro",
      });
      convDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)").run(1, blob, blob.length);
      convDb.close();

      await emptyImporter.scan();
      assert.deepEqual(store.agyState(), {
        connected: true,
        has_imported: true,
        state: "connected",
        status: "connected",
      });
      const connectedSeries = historyDailySeries(history, null, new Date("2026-12-16T12:00:00Z"), store.dailyUsage(), false, { agySource: store.agyState() });
      assert.equal(connectedSeries.log[0].tokens.agy, 400);
      assert.equal(connectedSeries.log[1].tokens.agy, 0);

      rmSync(convPath, { force: true });
      await emptyImporter.scan();
      assert.deepEqual(store.agyState(), {
        connected: false,
        has_imported: true,
        state: "not connected",
        status: "not connected now",
      });
      const disconnectedSeries = historyDailySeries(history, null, new Date("2026-12-16T12:00:00Z"), store.dailyUsage(), false, { agySource: store.agyState() });
      assert.equal(disconnectedSeries.sources.agy.status, "not connected now");
      assert.equal(disconnectedSeries.log[0].tokens.agy, 400, "previously imported day stays visible");
      assert.equal(disconnectedSeries.log[0].cached.agy, 1200);
      assert.equal(disconnectedSeries.log[1].tokens.agy, null, "later days without agy stay null instead of zero");
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("creates one privacy-safe session activity record per agy conversation and wires agent=agy through both log paths", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-sessions-"));
    try {
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });
      const canary = "PRIVATE-AGY-CONVERSATION-TEXT-CANARY";
      const convUuid = "99999999-aaaa-bbbb-cccc-dddddddddddd";
      const convPath = join(agyDir, `${convUuid}.db`);

      const convDb = new DatabaseSync(convPath);
      convDb.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      convDb.exec("CREATE TABLE messages(id INTEGER PRIMARY KEY, content TEXT)");
      convDb.prepare("INSERT INTO messages(id, content) VALUES(1, ?)").run(canary);
      const gen1 = buildGenBlob({
        input: 100,
        cached: 400,
        output: 50,
        timestampBytes: Buffer.from("2026-12-15T09:00:00.000Z", "utf8"),
        model: "gemini-2.5-flash",
        extraLabels: [["prompt_note", canary]],
      });
      const gen2 = buildGenBlob({
        input: 200,
        cached: 600,
        output: 75,
        timestampBytes: Buffer.from("2026-12-15T09:15:00.000Z", "utf8"),
        model: "gemini-2.5-pro",
      });
      convDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)").run(1, gen1, gen1.length);
      convDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)").run(2, gen2, gen2.length);
      convDb.close();

      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      db.exec(LOG_HISTORY_SCHEMA);
      const historyStore = new LogHistoryStore({ db });
      const tokenStore = new TokenSourceStore({ db, hostRoot: ROOT });
      const importer = new TokenSourceImporter({ store: tokenStore, root: dir, hostRoot: ROOT, agyDir, tmpDir: tmpWork });
      await importer.scan();

      const sessions = tokenStore.sessions("agy");
      assert.equal(sessions.length, 1);
      assert.equal(sessions[0].agent, "agy");
      assert.equal(sessions[0].event, "session");
      assert.equal(sessions[0].started_at, "2026-12-15T09:00:00.000Z");
      assert.equal(sessions[0].ended_at, "2026-12-15T09:15:00.000Z");
      assert.equal(sessions[0].model, "gemini-2.5-pro");
      assert.deepEqual(sessions[0].tokens, { input: 300, output: 125, cache_read: 1000, total: 425 });
      assert.equal(sessions[0].metadata_only, true);
      assert.equal(sessions[0].file, null);
      assert.equal(JSON.stringify(sessions).includes(canary), false);
      assert.equal(JSON.stringify(sessions).includes(convUuid), false);
      assert.equal(db.serialize().includes(Buffer.from(convUuid)), false, "raw conversation UUID filename must never persist in SQLite");

      // Path 1: recent / conversations logPage filter on agent=agy returns ONLY agy sessions.
      const claudeEvent = {
        id: "aaaaaaaaaaaaaaaaaaaaaaaa",
        time: "2026-12-15T10:00:00.000Z",
        agent: "claude",
        sender: "claude-code",
        recipient: "adam",
        model: "claude-sonnet-5-5",
        event: "answer",
        issue: 12,
        file: "ai-log/c.md",
      };
      const recentFiltered = logPage([claudeEvent, ...sessions], new URLSearchParams("agent=agy"));
      assert.equal(recentFiltered.agent, "agy");
      assert.equal(recentFiltered.matching, 1);
      assert.equal(recentFiltered.events.length, 1);
      assert.equal(recentFiltered.events[0].agent, "agy");
      assert.equal(recentFiltered.events[0].id, sessions[0].id);

      const convFiltered = logPage([claudeEvent, ...sessions], new URLSearchParams("scope=conversations&agent=agy"));
      assert.equal(convFiltered.agent, "agy");
      assert.equal(convFiltered.matching, 1);
      assert.equal(convFiltered.events[0].agent, "agy");

      // Path 2: history scope filter on agent=agy returns ONLY agy sessions.
      historyStore.begin("sess-fixture", 1);
      historyStore.applyBatch([{
        name: "claude.md",
        fingerprint: "f1",
        parsed: {
          kind: "event",
          legacy: false,
          event: {
            id: "bbbbbbbbbbbbbbbbbbbbbbbb",
            time: "2026-12-15T10:00:00.000Z",
            sender: "claude-code",
            recipient: "adam",
            model: "claude-sonnet-5-5",
            event: "answer",
            issue: 12,
            session: "s-claude",
            tokens: { input: 10, output: 5 },
          },
        },
      }], { cursor: 1, complete: true });

      const histAll = historyStore.page(new URLSearchParams("agent=all"));
      assert.equal(histAll.total, 2);
      assert.equal(histAll.matching, 2);
      const histAgy = historyStore.page(new URLSearchParams("agent=agy"));
      assert.equal(histAgy.agent, "agy");
      assert.equal(histAgy.matching, 1);
      assert.equal(histAgy.events.length, 1);
      assert.equal(histAgy.events[0].agent, "agy");
      assert.equal(histAgy.events[0].started_at, "2026-12-15T09:00:00.000Z");
      assert.equal(histAgy.events[0].ended_at, "2026-12-15T09:15:00.000Z");
      assert.equal(JSON.stringify(histAgy).includes(canary), false);
      assert.equal(JSON.stringify(histAgy).includes(convUuid), false);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("emits sanitized diagnostics for missing gen_metadata table, blobs without usage, unreadable blobs and corrupt DBs without leaking content", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-diag-"));
    try {
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });
      const secretText = "SECRET-PROMPT-CONTENT-NEVER-LEAK";

      // 1) DB without gen_metadata table.
      const noTableName = "no-table-secret-name.db";
      const db1 = new DatabaseSync(join(agyDir, noTableName));
      db1.exec("CREATE TABLE other_table(body TEXT)");
      db1.prepare("INSERT INTO other_table(body) VALUES(?)").run(secretText);
      db1.close();

      // 2) DB with a blob missing usage (field 1 present, no field 4), a blob missing counters, and an unreadable blob.
      const mixedName = "mixed-shapes-secret-name.db";
      const db2 = new DatabaseSync(join(agyDir, mixedName));
      db2.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const noUsageBlob = pbFieldBytes(1, pbLabel("prompt_text", secretText));
      const noCountersBlob = pbFieldBytes(1, pbFieldBytes(4, pbFieldBytes(7, Buffer.from("2026-12-15T10:00:00Z", "utf8"))));
      const unreadableBlob = Uint8Array.from([0x08, 0x80]); // truncated varint
      const ins = db2.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)");
      ins.run(1, noUsageBlob, noUsageBlob.length);
      ins.run(2, noCountersBlob, noCountersBlob.length);
      ins.run(3, unreadableBlob, unreadableBlob.length);
      db2.close();

      // 3) Corrupt DB file.
      const corruptName = "corrupt-secret-name.db";
      writeFileSync(join(agyDir, corruptName), `not sqlite ${secretText}`);

      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      db.exec(LOG_HISTORY_SCHEMA);
      const historyStore = new LogHistoryStore({ db });
      historyStore.begin("diag-fixture", 0);
      historyStore.finish();
      const tokenStore = new TokenSourceStore({ db, hostRoot: ROOT });
      const logHistory = new LogHistory({ store: historyStore, root: dir, tokenStore });
      const importer = new TokenSourceImporter({ store: tokenStore, root: dir, hostRoot: ROOT, agyDir, tmpDir: tmpWork });

      await importer.scan();
      const diagnostics = tokenStore.diagnostics("agy");
      const byReason = Object.fromEntries(diagnostics.map((d) => [d.reason, d]));
      assert.equal(byReason.missing_gen_metadata_table.count, 1);
      assert.equal(byReason.missing_usage.count, 2);
      assert.equal(byReason.unreadable_blob.count, 1);
      assert.equal(byReason.unreadable_database.count, 1);
      for (const diag of diagnostics) {
        assert.equal(diag.source, "agy");
        assert.match(diag.file_hash, /^[a-f0-9]{16}$/);
        assert.deepEqual(Object.keys(diag).sort(), ["count", "file_hash", "reason", "source"]);
      }

      // Diagnostics surface through LogHistory.view() (where other source diagnostics show) with zero content/filename leak.
      const view = logHistory.view(null, new Date("2026-12-15T12:00:00Z"));
      assert.equal(view.report.token_source_diagnostics.length, 4);
      assert.equal(view.tokenSources.diagnostics.length, 4);
      assert.equal(view.series.diagnostics.length, 4);
      const serialized = JSON.stringify(view);
      for (const forbidden of [secretText, noTableName, mixedName, corruptName]) {
        assert.equal(serialized.includes(forbidden), false, `must not expose ${forbidden}`);
      }
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("source precedence: conversation source wins for overlapping agy usage and cost; generation-key dedup and log-only fallback work consistently", async (t) => {
    // The first scan ends just before Berlin midnight, before either cross-day duplicate.
    t.mock.timers.enable({ apis: ["Date"], now: new Date("2026-12-15T22:59:59.500Z") });
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-prec-"));
    try {
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });

      // Conversation source has:
      // - 2026-12-15: 100 input tokens (gemini-2.5-flash) with request_id "req-cross-day" and cascade_id "cas-9" step 2.
      const convPath = join(agyDir, "77777777-8888-9999-aaaa-bbbbbbbbbbbb.db");
      const convDb = new DatabaseSync(convPath);
      convDb.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const convBlob = buildGenBlob({
        input: 100,
        output: 0,
        timestampBytes: Buffer.from("2026-12-15T22:59:59.000Z", "utf8"), // 23:59:59 CET on 2026-12-15
        model: "gemini-2.5-flash",
        extraLabels: [["request_id", "req-cross-day"], ["cascade_id", "cas-9"], ["last_step_index", "2"]],
      });
      convDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)").run(1, convBlob, convBlob.length);
      convDb.close();

      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      db.exec(LOG_HISTORY_SCHEMA);
      const historyStore = new LogHistoryStore({ db });
      const tokenStore = new TokenSourceStore({ db, hostRoot: ROOT });
      const logHistory = new LogHistory({ store: historyStore, root: dir, tokenStore });
      const importer = new TokenSourceImporter({ store: tokenStore, root: dir, hostRoot: ROOT, agyDir, tmpDir: tmpWork });
      await importer.scan();

      // ai-log has 4 agy records:
      // 1) Same day (2026-12-15) overlap without request_id (100 tokens) -> suppressed by conversation source on 2026-12-15.
      // 2) Cross-day same request_id ("req-cross-day") on 2026-12-16 (100 tokens) -> suppressed by generation key!
      // 3) Cross-day same cascade_id + step ("cas-9", step 2) on 2026-12-17 (100 tokens) -> suppressed by generation key!
      // 4) Log-only fallback on 2026-12-14 (200 input tokens, gemini-2.5-flash, distinct generation) -> kept in BOTH usage and cost!
      historyStore.begin("prec-fixture", 4);
      historyStore.applyBatch([
        {
          name: "day15-overlap.md",
          fingerprint: "f15",
          parsed: {
            kind: "event", legacy: false,
            event: { id: "111111111111111111111111", time: "2026-12-15T12:00:00.000Z", sender: "agy", recipient: "adam", model: "gemini-2.5-flash", event: "answer", issue: null, session: "s1", tokens: { input: 100, output: 0 } },
          },
        },
        {
          name: "day16-reqid.md",
          fingerprint: "f16",
          parsed: {
            kind: "event", legacy: false,
            event: { id: "222222222222222222222222", time: "2026-12-16T00:00:05.000Z", sender: "agy", recipient: "adam", model: "gemini-2.5-flash", event: "answer", issue: null, session: "s2", request_id: "req-cross-day", tokens: { input: 100, output: 0 } },
          },
        },
        {
          name: "day17-casstep.md",
          fingerprint: "f17",
          parsed: {
            kind: "event", legacy: false,
            event: { id: "333333333333333333333333", time: "2026-12-17T00:00:05.000Z", sender: "agy", recipient: "adam", model: "gemini-2.5-flash", event: "answer", issue: null, session: "s3", cascade_id: "cas-9", step: 2, tokens: { input: 100, output: 0 } },
          },
        },
        {
          name: "day14-fallback.md",
          fingerprint: "f14",
          parsed: {
            kind: "event", legacy: false,
            event: { id: "444444444444444444444444", time: "2026-12-14T10:00:00.000Z", sender: "agy", recipient: "adam", model: "gemini-2.5-flash", event: "answer", issue: null, session: "s4", request_id: "req-log-only", tokens: { input: 200, output: 0 } },
          },
        },
      ], { cursor: 4, complete: true });

      // Raw identifiers must never persist in SQLite.
      const serializedDb = db.serialize();
      assert.equal(serializedDb.includes(Buffer.from("req-cross-day")), false);
      assert.equal(serializedDb.includes(Buffer.from("cas-9")), false);

      const view = logHistory.view(null, new Date("2026-12-17T12:00:00Z"));
      const usageByDay = Object.fromEntries(view.series.log.map((d) => [d.day, d]));
      const costByDay = Object.fromEntries(view.series.cost.log.map((d) => [d.day, d]));

      // 2026-12-15: conversation source wins (100, not 200) for both usage and cost.
      assert.equal(usageByDay["2026-12-15"].tokens.agy, 100);
      assert.equal(Number(costByDay["2026-12-15"].usd.agy.toFixed(8)), 0.00003);

      // 2026-12-16 and 2026-12-17: duplicate generations excluded from both usage and cost.
      assert.equal(usageByDay["2026-12-16"].tokens.agy, null);
      assert.equal(costByDay["2026-12-16"].usd.agy, 0);
      assert.equal(usageByDay["2026-12-17"].tokens.agy, null);
      assert.equal(costByDay["2026-12-17"].usd.agy, 0);

      // A later readable scan covers both days. Excluded duplicates leave zero usage.
      t.mock.timers.setTime(Date.parse("2026-12-17T12:00:00Z"));
      await importer.scan();
      const rescanned = logHistory.view(null, new Date()).series.log;
      for (const day of ["2026-12-16", "2026-12-17"]) {
        assert.equal(rescanned.find(row => row.day === day).tokens.agy, 0);
      }

      // 2026-12-14: log-only fallback fills both usage and cost!
      assert.equal(usageByDay["2026-12-14"].tokens.agy, 200);
      assert.equal(Number(costByDay["2026-12-14"].usd.agy.toFixed(8)), 0.00006);
      assert.ok(agyGenerationKeys({ request_id: "req-cross-day" }).length === 1);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("source precedence regression: raw-counter-only (f6) agy generation covers its day in both usage and cost (#2298)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-f6-prec-"));
    try {
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });

      const convPath = join(agyDir, "f6000000-1111-2222-3333-444444444444.db");
      const convDb = new DatabaseSync(convPath);
      convDb.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const f6OnlyBlob = buildGenBlob({
        f6: 24,
        timestampBytes: Buffer.from("2026-12-15T10:00:00.000Z", "utf8"),
        model: "gemini-2.5-flash",
      });
      convDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)").run(1, f6OnlyBlob, f6OnlyBlob.length);
      convDb.close();

      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      db.exec(LOG_HISTORY_SCHEMA);
      const historyStore = new LogHistoryStore({ db });
      const tokenStore = new TokenSourceStore({ db, hostRoot: ROOT });
      const logHistory = new LogHistory({ store: historyStore, root: dir, tokenStore });
      const importer = new TokenSourceImporter({ store: tokenStore, root: dir, hostRoot: ROOT, agyDir, tmpDir: tmpWork });
      await importer.scan();

      historyStore.begin("f6-prec-fixture", 2);
      historyStore.applyBatch([
        {
          name: "day15-same-day.md",
          fingerprint: "fp15",
          parsed: {
            kind: "event", legacy: false,
            event: { id: "555555555555555555555555", time: "2026-12-15T12:00:00.000Z", sender: "agy", recipient: "adam", model: "gemini-2.5-flash", event: "answer", issue: null, session: "s15", tokens: { input: 100, output: 0 } },
          },
        },
        {
          name: "day14-fallback.md",
          fingerprint: "fp14",
          parsed: {
            kind: "event", legacy: false,
            event: { id: "666666666666666666666666", time: "2026-12-14T12:00:00.000Z", sender: "agy", recipient: "adam", model: "gemini-2.5-flash", event: "answer", issue: null, session: "s14", tokens: { input: 100, output: 0 } },
          },
        },
      ], { cursor: 2, complete: true });

      // Both dailyUsage() and rows() agree on the covered day set via the shared predicate.
      assert.deepEqual([...agyCoveredDays(tokenStore.dailyUsage())], ["2026-12-15"]);
      assert.deepEqual([...agyCoveredDays(tokenStore.rows())], ["2026-12-15"]);
      assert.equal(agyRowCoversDay(tokenStore.rows()[0]), true);

      const view = logHistory.view(null, new Date("2026-12-15T12:00:00Z"));
      const usageByDay = Object.fromEntries(view.series.log.map((d) => [d.day, d]));
      const costByDay = Object.fromEntries(view.series.cost.log.map((d) => [d.day, d]));

      // Same-day 100-token ai-log entry is suppressed in BOTH usage (0) and cost ($0, not $0.00003).
      assert.equal(usageByDay["2026-12-15"].tokens.agy, 0);
      assert.equal(costByDay["2026-12-15"].usd.agy, 0);
      assert.deepEqual(tokenStore.agyExtras().map((r) => ({ ...r })), [
        { day: "2026-12-15", model: "gemini-2.5-flash", agy_f6: 24, agy_f9: 0, agy_f10: 0 },
      ]);
      // Uncovered day still falls back to ai-log in both usage and cost.
      assert.equal(usageByDay["2026-12-14"].tokens.agy, 100);
      assert.equal(Number(costByDay["2026-12-14"].usd.agy.toFixed(8)), 0.00003);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("storage secret policy masks credential-shaped and configured-secret agy models before persistence and publication (R-51-17)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-secrets-"));
    try {
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });

      const tokenCanary = "ghp_" + "C4n4ryM0d3lT0k3n0123456789ab";
      const configuredCanary = "canary-configured-secret-model-2359";
      const sanitize = createStoragePolicy({ secrets: [configuredCanary] });

      const tokenBlob = buildGenBlob({
        input: 80,
        output: 20,
        timestampBytes: Buffer.from("2026-12-15T10:00:00.000Z", "utf8"),
        model: tokenCanary,
      });
      const configuredBlob = buildGenBlob({
        input: 40,
        output: 10,
        timestampBytes: Buffer.from("2026-12-15T10:05:00.000Z", "utf8"),
        model: configuredCanary,
      });

      // Direct parser check with both default storageSafe and configured policy.
      assert.equal(parseAgyRecord(tokenBlob).row.model, "unknown");
      assert.equal(parseAgyRecord(configuredBlob, { sanitize }).row.model, "unknown");

      const convPath = join(agyDir, "secret-model-conv.db");
      const convDb = new DatabaseSync(convPath);
      convDb.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const ins = convDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)");
      ins.run(1, tokenBlob, tokenBlob.length);
      ins.run(2, configuredBlob, configuredBlob.length);
      convDb.close();

      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      db.exec(LOG_HISTORY_SCHEMA);
      const historyStore = new LogHistoryStore({ db, sanitize });
      const tokenStore = new TokenSourceStore({ db, hostRoot: ROOT, sanitize });
      const importer = new TokenSourceImporter({ store: tokenStore, root: dir, hostRoot: ROOT, agyDir, tmpDir: tmpWork });
      await importer.scan();

      // Direct TokenSourceStore.apply also enforces the secret policy before persistence.
      tokenStore.apply(
        "agy:direct-apply.db",
        { size: 1, mtime_ms: 1, offset: 1, ctx: { note: configuredCanary } },
        [{ day: "2026-12-16", agent: "agy", model: tokenCanary, worktree: "", agent_id: "", input: 10, output: 5, cache_read: 0, cache_read_reported: 0, cache_read_daily: 0, cache_creation: 0, reasoning: 0, counted: 15, messages: 1 }],
        { session: { agent: "agy", started_at: "2026-12-16T10:00:00.000Z", ended_at: "2026-12-16T10:01:00.000Z", ended_ms: Date.parse("2026-12-16T10:01:00.000Z"), model: configuredCanary, input: 10, output: 5, cache_read: 0, cache_read_reported: 0, counted: 15, messages: 1 } },
      );

      // Verify stored SQLite bytes and rows contain neither canary.
      const dbBytes = db.serialize();
      for (const secret of [tokenCanary, configuredCanary]) {
        assert.equal(dbBytes.includes(Buffer.from(secret)), false, `SQLite bytes must not persist ${secret}`);
      }
      assert.ok(tokenStore.rows().every((r) => r.model === "unknown"));

      // Verify sessions(), recent/conversations logPage(), history page(), and route handler expose neither canary.
      const sessions = tokenStore.sessions("agy");
      assert.equal(sessions.length, 2);
      assert.ok(sessions.every((s) => s.model === "unknown"));
      const routes = createLogRoutes({
        events: () => sessions,
        historyPage: (params) => historyStore.page(params),
      });
      const checks = [
        JSON.stringify(sessions),
        JSON.stringify(logPage(sessions, new URLSearchParams("agent=agy"))),
        JSON.stringify(logPage(sessions, new URLSearchParams("scope=conversations&agent=agy"))),
        JSON.stringify(historyStore.page(new URLSearchParams("agent=agy"))),
        JSON.stringify(historyStore.page(new URLSearchParams("agent=agy"), { extraSessions: [{ ...sessions[0], model: tokenCanary }] })),
        JSON.stringify((await routes.handle("/api/log", new URLSearchParams("scope=history&agent=agy"))).body),
      ];
      for (const payload of checks) {
        assert.equal(payload.includes(tokenCanary), false);
        assert.equal(payload.includes(configuredCanary), false);
      }

      // Defense in depth: even a raw legacy row in token_source_sessions is masked on read.
      const updated = db.prepare("UPDATE token_source_sessions SET model=? WHERE path=?").run(tokenCanary, "agy:direct-apply.db");
      assert.equal(updated.changes, 1);
      assert.equal(JSON.stringify(tokenStore.sessions("agy")).includes(tokenCanary), false);
      assert.equal(JSON.stringify(historyStore.page(new URLSearchParams("agent=agy"))).includes(tokenCanary), false);
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("bounded agy import rejects oversized DB+WAL files with sanitized diagnostic, skips oversized blobs as unreadable, and handles batch boundaries", async () => {
    assert.ok(Number.isSafeInteger(MAX_AGY_COPY_BYTES) && MAX_AGY_COPY_BYTES > 0);
    assert.ok(Number.isSafeInteger(MAX_AGY_BLOB_BYTES) && MAX_AGY_BLOB_BYTES > 0);
    assert.ok(Number.isSafeInteger(AGY_ROW_BATCH_SIZE) && AGY_ROW_BATCH_SIZE > 0);

    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-bounded-"));
    let walConvDb = null;
    let batchDb = null;
    try {
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });

      // 1) Oversized standalone DB file (> maxAgyCopyBytes).
      const bigDbName = "oversized-secret-standalone.db";
      const bigDbPath = join(agyDir, bigDbName);
      writeFileSync(bigDbPath, Buffer.alloc(4096, 0x41));

      // 2) DB whose main file is under the limit, but main + WAL exceeds maxAgyCopyBytes.
      const walBigName = "oversized-secret-wal.db";
      const walBigPath = join(agyDir, walBigName);
      walConvDb = new DatabaseSync(walBigPath);
      walConvDb.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
      walConvDb.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      walConvDb.exec("PRAGMA wal_checkpoint(TRUNCATE)");
      const walPad = Buffer.alloc(6000, 0x42);
      walConvDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(1, ?, ?)").run(walPad, walPad.length);
      const dbSize = statSync(walBigPath).size;
      const walSize = statSync(`${walBigPath}-wal`).size;
      const combinedLimit = dbSize + Math.floor(walSize / 2);
      assert.ok(dbSize <= combinedLimit && dbSize + walSize > combinedLimit, "DB alone fits, DB+WAL exceeds limit");

      // Check oversized files with injected maxAgyCopyBytes = combinedLimit (and 2048 for standalone).
      const db1 = new DatabaseSync(":memory:");
      db1.exec("PRAGMA foreign_keys=ON");
      const store1 = new TokenSourceStore({ db: db1, hostRoot: ROOT });
      const importer1 = new TokenSourceImporter({
        store: store1,
        root: dir,
        hostRoot: ROOT,
        agyDir,
        tmpDir: tmpWork,
        maxAgyCopyBytes: Math.min(2048, combinedLimit),
      });
      assert.equal(await importer1.scan(), true);
      assert.equal(await importer1.scan(), false, "repeated scan of oversized files is idempotent");
      assert.deepEqual(readdirSync(tmpWork), [], "no temp files left after rejecting oversized DBs");
      assert.equal(store1.rows().length, 0);
      const oversizedDiags = store1.diagnostics("agy");
      assert.equal(oversizedDiags.length, 2);
      for (const d of oversizedDiags) {
        assert.equal(d.source, "agy");
        assert.equal(d.reason, "oversized_database");
        assert.equal(d.count, 1);
        assert.match(d.file_hash, /^[a-f0-9]{16}$/);
      }
      const diagJson = JSON.stringify(oversizedDiags);
      assert.equal(diagJson.includes(bigDbName), false);
      assert.equal(diagJson.includes(walBigName), false);

      // Also test DB+WAL specifically where DB alone is below limit and DB+WAL crosses it.
      const dbWal = new DatabaseSync(":memory:");
      dbWal.exec("PRAGMA foreign_keys=ON");
      const storeWal = new TokenSourceStore({ db: dbWal, hostRoot: ROOT });
      const importerWal = new TokenSourceImporter({
        store: storeWal,
        root: dir,
        hostRoot: ROOT,
        agyDir,
        tmpDir: tmpWork,
        maxAgyCopyBytes: combinedLimit,
      });
      await importerWal.scan();
      assert.equal(storeWal.file(agyFileKey(walBigName)), null);
      assert.ok(storeWal.diagnostics("agy").some((d) => d.reason === "oversized_database"));
      assert.equal(dbWal.serialize().includes(Buffer.from(walBigName)), false);
      assert.deepEqual(readdirSync(tmpWork), []);

      // Clean out the oversized DBs before testing blob and batch limits.
      walConvDb.close();
      walConvDb = null;
      rmSync(bigDbPath, { force: true });
      rmSync(walBigPath, { force: true });
      rmSync(`${walBigPath}-wal`, { force: true });
      rmSync(`${walBigPath}-shm`, { force: true });

      // 3) Oversized blob row inside a valid DB + batch boundary (7 rows with agyRowBatchSize = 3 -> 3 + 3 + 1,
      //    plus incremental append of 3 rows -> exact batch multiple 3).
      const batchPath = join(agyDir, "batch-and-blob.db");
      batchDb = new DatabaseSync(batchPath);
      batchDb.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
      batchDb.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const ins = batchDb.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)");
      const makeGen = (minute) => buildGenBlob({
        input: 10,
        output: 5,
        timestampBytes: Buffer.from(`2026-12-15T10:${String(minute).padStart(2, "0")}:00.000Z`, "utf8"),
        model: "gemini-2.5-pro",
      });
      const hugeBlob = pbFieldBytes(1, pbConcat(
        pbFieldBytes(4, pbConcat(pbFieldVarint(1, 999), pbFieldBytes(7, Buffer.from("2026-12-15T10:50:00.000Z", "utf8")))),
        pbFieldBytes(99, Buffer.alloc(600, 0x58)),
      ));
      assert.ok(hugeBlob.byteLength > 256);
      assert.deepEqual(parseAgyRecord(hugeBlob, { maxBlobBytes: 256 }), { ok: false, reason: "unreadable" });

      // Insert 7 rows: idx 1 is oversized (tests first_idx bounded hashing too!), idx 2..4 valid, idx 5 oversized, idx 6..7 valid -> 5 valid + 2 oversized.
      ins.run(1, hugeBlob, hugeBlob.length);
      ins.run(2, makeGen(2), makeGen(2).length);
      ins.run(3, makeGen(3), makeGen(3).length);
      ins.run(4, makeGen(4), makeGen(4).length);
      ins.run(5, hugeBlob, hugeBlob.length);
      ins.run(6, makeGen(6), makeGen(6).length);
      ins.run(7, makeGen(7), makeGen(7).length);

      const db2 = new DatabaseSync(":memory:");
      db2.exec("PRAGMA foreign_keys=ON");
      const store2 = new TokenSourceStore({ db: db2, hostRoot: ROOT });
      const importer2 = new TokenSourceImporter({
        store: store2,
        root: dir,
        hostRoot: ROOT,
        agyDir,
        tmpDir: tmpWork,
        maxAgyBlobBytes: 256,
        agyRowBatchSize: 3,
      });
      assert.equal(await importer2.scan(), true);
      assert.equal(store2.dailyUsage().get("2026-12-15").agy.counted, 5 * 15);
      assert.equal(store2.unreadableCount("agy"), 2);
      assert.equal(store2.file(agyFileKey("batch-and-blob.db")).offset, 7);
      const blobDiag = store2.diagnostics("agy").find((d) => d.reason === "unreadable_blob");
      assert.equal(blobDiag?.count, 2);

      // Incremental append of exactly 3 rows (exact batch boundary) + re-scan.
      ins.run(8, makeGen(8), makeGen(8).length);
      ins.run(9, makeGen(9), makeGen(9).length);
      ins.run(10, makeGen(10), makeGen(10).length);
      assert.equal(await importer2.scan(), true);
      assert.equal(store2.dailyUsage().get("2026-12-15").agy.counted, 8 * 15);
      assert.equal(store2.unreadableCount("agy"), 2);
      assert.equal(store2.file(agyFileKey("batch-and-blob.db")).offset, 10);
      assert.equal(await importer2.scan(), false);

      db1.close();
      dbWal.close();
      db2.close();
    } finally {
      try { walConvDb?.close(); } catch { /* ignore */ }
      try { batchDb?.close(); } catch { /* ignore */ }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("rejects invalid generations on import and diagnoses unsafe totals on read (#2376)", async () => {
    const MAX = Number.MAX_SAFE_INTEGER;
    const HALF_OVER = 5_000_000_000_000_000; // 5e15: safe alone, 2 * 5e15 = 1e16 > MAX_SAFE_INTEGER

    // 1) Individual generations whose derived totals exceed MAX_SAFE_INTEGER are rejected.
    const singleOverflowCounted = buildGenBlob({
      input: MAX,
      output: 1,
      timestampBytes: Buffer.from("2026-12-15T10:00:00.000Z", "utf8"),
      model: "gemini-2.5-pro",
    });
    const singleOverflowProcessed = buildGenBlob({
      input: MAX,
      output: 0,
      cached: 1,
      timestampBytes: Buffer.from("2026-12-15T10:01:00.000Z", "utf8"),
      model: "gemini-2.5-pro",
    });
    const singleOverflowCounter = buildGenBlob({
      input: BigInt(MAX) + 1n,
      output: 0,
      timestampBytes: Buffer.from("2026-12-15T10:02:00.000Z", "utf8"),
      model: "gemini-2.5-pro",
    });
    assert.deepEqual(parseAgyRecord(singleOverflowCounted), { ok: false, reason: "invalid_counter" });
    assert.deepEqual(parseAgyRecord(singleOverflowProcessed), { ok: false, reason: "invalid_counter" });
    assert.deepEqual(parseAgyRecord(singleOverflowCounter), { ok: false, reason: "invalid_counter" });

    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-safe-int-"));
    let dbA = null;
    let dbB = null;
    let dbC = null;
    try {
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });

      // File A: single-generation overflow + one valid small generation.
      const pathA = join(agyDir, "a1111111-1111-1111-1111-111111111111.db");
      dbA = new DatabaseSync(pathA);
      dbA.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const insA = dbA.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)");
      const smallValid = buildGenBlob({
        input: 100,
        output: 50,
        timestampBytes: Buffer.from("2026-12-14T10:00:00.000Z", "utf8"),
        model: "gemini-2.5-pro",
      });
      insA.run(1, singleOverflowCounted, singleOverflowCounted.length);
      insA.run(2, singleOverflowProcessed, singleOverflowProcessed.length);
      insA.run(3, smallValid, smallValid.length);
      insA.run(4, singleOverflowCounter, singleOverflowCounter.length);
      dbA.close();
      dbA = null;

      // File B: two individually safe generations on the same day whose sum exceeds MAX_SAFE_INTEGER,
      // plus a third safe generation on another day that would overflow the conversation session total.
      const pathB = join(agyDir, "b2222222-2222-2222-2222-222222222222.db");
      dbB = new DatabaseSync(pathB);
      dbB.exec("PRAGMA journal_mode=WAL; PRAGMA wal_autocheckpoint=0");
      dbB.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const insB = dbB.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)");
      const halfDay15 = buildGenBlob({
        input: HALF_OVER,
        output: 0,
        timestampBytes: Buffer.from("2026-12-15T10:00:00.000Z", "utf8"),
        model: "gemini-2.5-pro",
      });
      const halfDay15OtherModel = buildGenBlob({
        input: HALF_OVER,
        output: 0,
        timestampBytes: Buffer.from("2026-12-15T11:00:00.000Z", "utf8"),
        model: "gemini-2.5-flash",
      });
      const halfDay16SessionOverflow = buildGenBlob({
        input: HALF_OVER,
        output: 0,
        timestampBytes: Buffer.from("2026-12-16T10:00:00.000Z", "utf8"),
        model: "gemini-2.5-pro",
      });
      insB.run(1, halfDay15, halfDay15.length);
      insB.run(2, halfDay15OtherModel, halfDay15OtherModel.length);
      insB.run(3, halfDay16SessionOverflow, halfDay16SessionOverflow.length);

      // File C: another file on the same day (2026-12-15) whose safe generation would overflow the cross-file daily sum.
      const pathC = join(agyDir, "c3333333-3333-3333-3333-333333333333.db");
      dbC = new DatabaseSync(pathC);
      dbC.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      const insC = dbC.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)");
      insC.run(1, halfDay15, halfDay15.length);
      dbC.close();
      dbC = null;

      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      db.exec(LOG_HISTORY_SCHEMA);
      const historyStore = new LogHistoryStore({ db });
      historyStore.begin("safe-int-fixture", 0);
      historyStore.finish();
      const tokenStore = new TokenSourceStore({ db, hostRoot: ROOT });
      const logHistory = new LogHistory({ store: historyStore, root: dir, tokenStore });
      const importer = new TokenSourceImporter({ store: tokenStore, root: dir, hostRoot: ROOT, agyDir, tmpDir: tmpWork });

      assert.equal(await importer.scan(), true);

      // dailyUsage(), rows(), agyExtras(), sessions(), and LogHistory.view() all succeed without throwing!
      assert.deepEqual(tokenStore.dailyUsage().get("2026-12-14").agy, { counted: 150, cached: null });
      assert.equal(tokenStore.dailyUsage().get("2026-12-15"), undefined);
      assert.equal(tokenStore.dailyUsage().get("2026-12-16").agy.counted, HALF_OVER);
      assert.equal(tokenStore.usageDayAgentTotal("2026-12-15", "agy"), null);
      assert.equal(tokenStore.dayTotals().get("2026-12-15|agy"), null);
      assert.equal(tokenStore.rows().length, 3);
      assert.equal(tokenStore.agyExtras().length, 4);
      assert.equal(tokenStore.sessions("agy").length, 2);

      // Further valid generations are retained even on an overflowing day.
      insB.run(4, halfDay15, halfDay15.length);
      const smallAppend = buildGenBlob({
        input: 25,
        output: 5,
        timestampBytes: Buffer.from("2026-12-15T12:00:00.000Z", "utf8"),
        model: "gemini-2.5-pro",
      });
      insB.run(5, smallAppend, smallAppend.length);

      assert.equal(await importer.scan(), true);
      assert.equal(tokenStore.dailyUsage().get("2026-12-15"), undefined);

      assert.equal(db.prepare("SELECT count(*) n FROM token_source_agy_generations").get().n, 7);
      // Three invalid inputs, one overflowing day and one overflowing session.
      const invalid = tokenStore.diagnostics("agy").filter(d => d.reason === "invalid_counter");
      assert.deepEqual(invalid.map(d => d.count).sort(), [2, 3]);

      // Direct TokenSourceStore.apply() also blocks unsafe individual and cumulative rows before committing.
      tokenStore.apply(
        agyFileKey("direct-overflow-test.db"),
        { size: 1, mtime_ms: 1, offset: 1, ctx: {} },
        [
          { day: "2026-12-15", agent: "agy", model: "gemini-2.5-pro", worktree: "", agent_id: "", input: HALF_OVER, output: 0, cache_read: 0, cache_read_reported: 0, cache_read_daily: 0, cache_creation: 0, reasoning: 0, counted: HALF_OVER, messages: 1 },
          { day: "2026-12-17", agent: "agy", model: "gemini-2.5-pro", worktree: "", agent_id: "", input: MAX, output: 1, cache_read: 0, cache_read_reported: 0, cache_read_daily: 0, cache_creation: 0, reasoning: 0, counted: MAX + 1, messages: 1 },
        ],
      );
      assert.equal(tokenStore.dailyUsage().get("2026-12-15"), undefined);
      assert.equal(tokenStore.dailyUsage().get("2026-12-17"), undefined);

      // Snapshot/view generation completes cleanly with diagnostics surfaced and no raw filenames persisted.
      const view = logHistory.view(null, new Date("2026-12-17T12:00:00Z"));
      assert.ok(view.series.diagnostics.some((d) => d.reason === "unsafe_totals"));
      const dbBytes = db.serialize();
      for (const uuid of [
        "a1111111-1111-1111-1111-111111111111",
        "b2222222-2222-2222-2222-222222222222",
        "c3333333-3333-3333-3333-333333333333",
      ]) {
        assert.equal(dbBytes.includes(Buffer.from(uuid)), false);
      }
      db.close();
    } finally {
      try { dbA?.close(); } catch { /* ignore */ }
      try { dbB?.close(); } catch { /* ignore */ }
      try { dbC?.close(); } catch { /* ignore */ }
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("rejects and diagnoses unsupported agy gen_metadata schemas and non-safe-integer indices so secret canaries never reach stored state (#2298)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-idx-security-"));
    try {
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });

      const canaryTextIdx = "canary-secret-idx-text-2359";
      const canaryDynIdx = "canary-secret-idx-dynamic-2359";
      const sanitize = createStoragePolicy({ secrets: [canaryTextIdx, canaryDynIdx] });
      const validBlob = buildGenBlob({
        input: 80,
        output: 20,
        timestampBytes: Buffer.from("2026-12-15T10:00:00.000Z", "utf8"),
        model: "gemini-2.5-pro",
      });

      // 1) gen_metadata with idx TEXT carrying a configured secret canary.
      const textSchemaName = "idx-text-schema.db";
      const db1 = new DatabaseSync(join(agyDir, textSchemaName));
      db1.exec("CREATE TABLE gen_metadata(idx TEXT, data BLOB, size INTEGER)");
      db1.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)").run(canaryTextIdx, validBlob, validBlob.length);
      db1.close();

      // 2) gen_metadata with idx INTEGER (not PRIMARY KEY) storing a dynamic TEXT canary.
      const dynTextName = "idx-dynamic-text.db";
      const db2 = new DatabaseSync(join(agyDir, dynTextName));
      db2.exec("CREATE TABLE gen_metadata(idx INTEGER, data BLOB, size INTEGER)");
      db2.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)").run(canaryDynIdx, validBlob, validBlob.length);
      db2.close();

      // 3) gen_metadata with negative and > MAX_SAFE_INTEGER indices.
      const rangeName = "idx-out-of-range.db";
      const db3 = new DatabaseSync(join(agyDir, rangeName));
      db3.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      db3.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(-1, ?, ?)").run(validBlob, validBlob.length);
      const insertLargeIdx = db3.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(9007199254740993, ?, ?)");
      insertLargeIdx.setReadBigInts(true);
      insertLargeIdx.run(validBlob, validBlob.length);
      db3.close();

      // 4) gen_metadata missing required columns.
      const missingColsName = "idx-missing-cols.db";
      const db4 = new DatabaseSync(join(agyDir, missingColsName));
      db4.exec("CREATE TABLE gen_metadata(other TEXT)");
      db4.prepare("INSERT INTO gen_metadata(other) VALUES(?)").run(canaryTextIdx);
      db4.close();

      // 5) Valid gen_metadata with idx = 0 still imports cleanly.
      const validZeroName = "idx-valid-zero.db";
      const db5 = new DatabaseSync(join(agyDir, validZeroName));
      db5.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
      db5.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(0, ?, ?)").run(validBlob, validBlob.length);
      db5.close();

      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({ db, hostRoot: ROOT, sanitize });
      const importer = new TokenSourceImporter({ store, root: dir, hostRoot: ROOT, agyDir, tmpDir: tmpWork });

      assert.equal(await importer.scan(), true);
      assert.equal(await importer.scan(), false, "repeated scan skips unchanged unsupported-schema databases");

      // Neither canary may reach token_source_files.offset, ctx, diagnostics, or raw SQLite bytes.
      const rawBytes = db.serialize();
      for (const secret of [canaryTextIdx, canaryDynIdx]) {
        assert.equal(Buffer.from(rawBytes).includes(Buffer.from(secret)), false, `SQLite bytes must not retain ${secret}`);
      }
      const fileRows = db.prepare("SELECT * FROM token_source_files").all();
      assert.equal(fileRows.length, 5);
      for (const row of fileRows) {
        assert.ok(Number.isSafeInteger(row.offset) && row.offset >= -1);
      }
      for (const badName of [textSchemaName, dynTextName, rangeName, missingColsName]) {
        const state = store.file(agyFileKey(badName));
        assert.equal(state.offset, -1);
        assert.equal(state.ctx.last_idx, null);
        assert.equal(state.ctx.first_idx, null);
        assert.equal(state.ctx.unsupported_schema, 1);
      }
      const unsupportedDiags = store.diagnostics("agy").filter((d) => d.reason === "unsupported_schema");
      assert.equal(unsupportedDiags.length, 4);
      assert.ok(unsupportedDiags.every((d) => d.source === "agy" && d.count === 1 && /^[a-f0-9]{16}$/.test(d.file_hash)));
      assert.equal(JSON.stringify(unsupportedDiags).includes(canaryTextIdx), false);
      assert.equal(JSON.stringify(unsupportedDiags).includes(canaryDynIdx), false);

      // Only the valid idx=0 database contributed usage and a session.
      assert.deepEqual(store.dailyUsage().get("2026-12-15").agy, { counted: 100, cached: null });
      assert.equal(store.file(agyFileKey(validZeroName)).offset, 0);
      assert.equal(store.sessions("agy").length, 1);

      // Direct TokenSourceStore.apply() also rejects non-safe-integer offsets and nulls non-safe-integer ctx indices.
      assert.throws(
        () => store.apply(agyFileKey("direct-text-offset.db"), { size: 1, mtime_ms: 1, offset: canaryTextIdx, ctx: {} }, []),
        RangeError,
      );
      assert.throws(
        () => store.apply(agyFileKey("direct-neg-offset.db"), { size: 1, mtime_ms: 1, offset: -2, ctx: {} }, []),
        RangeError,
      );
      store.apply(
        agyFileKey("direct-bad-ctx.db"),
        { size: 1, mtime_ms: 1, offset: -1, ctx: { last_idx: canaryTextIdx, first_idx: canaryDynIdx } },
        [],
      );
      const directState = store.file(agyFileKey("direct-bad-ctx.db"));
      assert.equal(directState.offset, -1);
      assert.equal(directState.ctx.last_idx, null);
      assert.equal(directState.ctx.first_idx, null);
      const rawBytesAfter = db.serialize();
      for (const secret of [canaryTextIdx, canaryDynIdx]) {
        assert.equal(Buffer.from(rawBytesAfter).includes(Buffer.from(secret)), false, `SQLite bytes after direct apply must not retain ${secret}`);
      }
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("multi-file scan scopes daily total aggregation to affected day/agent groups without re-aggregating full history per file (#2298)", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-agy-scaling-"));
    try {
      const codex = join(dir, "codex");
      const claude = join(dir, "claude");
      const project = join(dir, "project");
      const agyDir = join(dir, "conversations");
      const tmpWork = join(dir, "tmp");
      mkdirSync(join(codex, "2026", "12", "15"), { recursive: true });
      mkdirSync(join(claude, "sess", "subagents"), { recursive: true });
      mkdirSync(join(project, "ai-log"), { recursive: true });
      mkdirSync(agyDir, { recursive: true });
      mkdirSync(tmpWork, { recursive: true });

      const writeAgyDb = (name, records, { padBytes = 0 } = {}) => {
        const dbPath = join(agyDir, name);
        const conv = new DatabaseSync(dbPath);
        conv.exec("CREATE TABLE gen_metadata(idx INTEGER PRIMARY KEY, data BLOB, size INTEGER)");
        const ins = conv.prepare("INSERT INTO gen_metadata(idx, data, size) VALUES(?, ?, ?)");
        for (const [idx, rec] of records.entries()) {
          const blob = buildGenBlob({
            input: rec.input,
            output: rec.output,
            timestampBytes: Buffer.from(rec.iso, "utf8"),
            model: rec.model ?? "gemini-2.5-pro",
          });
          ins.run(idx + 1, blob, blob.length);
        }
        if (padBytes > 0) {
          conv.exec("CREATE TABLE pad(x BLOB)");
          conv.prepare("INSERT INTO pad(x) VALUES(zeroblob(?))").run(padBytes);
        }
        conv.close();
        return dbPath;
      };

      // Six agy databases spanning 5 days (three share 2026-12-14), plus two Codex and two Claude files on 2026-12-15.
      writeAgyDb("conv-01.db", [{ input: 100, output: 10, iso: "2026-12-11T10:00:00.000Z" }], { padBytes: 12288 });
      writeAgyDb("conv-02.db", [{ input: 200, output: 20, iso: "2026-12-12T10:00:00.000Z" }]);
      writeAgyDb("conv-03.db", [{ input: 300, output: 30, iso: "2026-12-13T10:00:00.000Z" }]);
      writeAgyDb("conv-04.db", [{ input: 400, output: 40, iso: "2026-12-14T10:00:00.000Z" }]);
      writeAgyDb("conv-05.db", [{ input: 50, output: 5, iso: "2026-12-14T11:00:00.000Z" }]);
      writeAgyDb("conv-06.db", [
        { input: 60, output: 6, iso: "2026-12-14T12:00:00.000Z" },
        { input: 70, output: 7, iso: "2026-12-15T10:00:00.000Z" },
      ]);

      writeFileSync(
        join(codex, "2026", "12", "15", "rollout-1.jsonl"),
        meta(ROOT, "s-scale-1") + turn("gpt-5.2-codex") + count("2026-12-15T10:00:00Z", [100, 40, 10]),
      );
      writeFileSync(
        join(codex, "2026", "12", "15", "rollout-2.jsonl"),
        meta(ROOT, "s-scale-2") + turn("gpt-5.2-codex") + count("2026-12-15T11:00:00Z", [200, 50, 20]),
      );
      const claudeMsg = (id, input, output, cacheRead) =>
        line({
          type: "assistant",
          timestamp: "2026-12-15T10:00:00Z",
          cwd: ROOT,
          message: { id, model: "claude-sonnet-4-5", usage: { input_tokens: input, output_tokens: output, cache_read_input_tokens: cacheRead } },
        });
      writeFileSync(join(claude, "sess", "subagents", "agent-sc1.jsonl"), claudeMsg("m-sc1", 10, 5, 30));
      writeFileSync(join(claude, "sess", "subagents", "agent-sc2.jsonl"), claudeMsg("m-sc2", 20, 10, 40));

      const aggCalls = [];
      const db = new DatabaseSync(":memory:");
      db.exec("PRAGMA foreign_keys=ON");
      const store = new TokenSourceStore({
        db,
        hostRoot: ROOT,
        onAggregate: (call) => aggCalls.push(call),
      });
      const importer = new TokenSourceImporter({
        store,
        root: project,
        hostRoot: ROOT,
        codexDir: codex,
        claudeDir: claude,
        agyDir,
        tmpDir: tmpWork,
      });

      // 1) Only the incremental Claude and Codex imports need pre-commit group lookups.
      assert.equal(await importer.scan(), true);
      assert.equal(aggCalls.filter((c) => c.scope === "full").length, 0, "full-history aggregation must never run per file");
      assert.equal(aggCalls.length, 2, "exactly one scoped lookup per distinct touched (day, agent) group");
      assert.deepEqual(
        aggCalls.map((c) => `${c.day}|${c.agent}`).sort(),
        [
          "2026-12-15|claude",
          "2026-12-15|codex",
        ],
      );
      assert.ok(aggCalls.every((c) => c.scope === "group" && c.excludePath === null));

      // Verify all Claude, Codex and agy figures remain exact.
      assert.deepEqual(store.dailyUsage().get("2026-12-15").codex, { counted: 240, cached: 90 });
      assert.deepEqual(store.dailyUsage().get("2026-12-15").claude, { counted: 45, cached: 70 });
      assert.deepEqual(store.dailyUsage().get("2026-12-11").agy, { counted: 110, cached: null });
      assert.deepEqual(store.dailyUsage().get("2026-12-12").agy, { counted: 220, cached: null });
      assert.deepEqual(store.dailyUsage().get("2026-12-13").agy, { counted: 330, cached: null });
      assert.deepEqual(store.dailyUsage().get("2026-12-14").agy, { counted: 561, cached: null });
      assert.deepEqual(store.dailyUsage().get("2026-12-15").agy, { counted: 77, cached: null });

      // 2) Adding one new agy database on a new day needs no day lookup.
      aggCalls.length = 0;
      writeAgyDb("conv-07.db", [{ input: 90, output: 10, iso: "2026-12-16T10:00:00.000Z" }]);
      assert.equal(await importer.scan(), true);
      assert.deepEqual(aggCalls, []);
      assert.deepEqual(store.dailyUsage().get("2026-12-16").agy, { counted: 100, cached: null });

      // 3) Cross-file safe-integer overflow on a shared day is diagnosed at read time.
      aggCalls.length = 0;
      const HALF_OVER = 5_000_000_000_000_000;
      writeAgyDb("conv-08.db", [{ input: HALF_OVER, output: 0, iso: "2026-12-17T10:00:00.000Z" }]);
      writeAgyDb("conv-09.db", [{ input: HALF_OVER, output: 0, iso: "2026-12-17T11:00:00.000Z" }]);
      assert.equal(await importer.scan(), true);
      assert.deepEqual(aggCalls, []);
      assert.equal(store.dailyUsage().get("2026-12-17"), undefined);
      assert.equal(store.diagnostics("agy").filter((d) => d.reason === "invalid_counter").reduce((s, d) => s + d.count, 0), 1);

      // 4) Lower counters leave stored usage intact without affecting other days.
      aggCalls.length = 0;
      rmSync(join(agyDir, "conv-01.db"), { force: true });
      writeAgyDb("conv-01.db", [{ input: 40, output: 2, iso: "2026-12-11T10:00:00.000Z" }]);
      assert.equal(await importer.scan(), true);
      assert.equal(aggCalls.filter((c) => c.scope === "full").length, 0);
      assert.deepEqual(aggCalls, []);
      assert.deepEqual(store.dailyUsage().get("2026-12-11").agy, { counted: 110, cached: null });
      assert.deepEqual(store.dailyUsage().get("2026-12-14").agy, { counted: 561, cached: null });
      db.close();
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
