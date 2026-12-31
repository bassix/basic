// Runtime archive projections stay durable across live-window rotation and lifecycle changes.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, realpath, rename, symlink, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { LOG_HISTORY_SCHEMA } from "../log-history-schema.mjs";
import { LogHistoryStore } from "../log-history-store.mjs";
import { loadConfig } from "../config.mjs";
import { historyCoverageSummary } from "../../frontend/scripts/lib/history-coverage.js";
import { LogHistory } from "../log-history.mjs";
import { historyDailySeries } from "../log-history-series.mjs";
import { dayOf } from "../metrics/series.mjs";
import { buildMetrics } from "../metrics/index.mjs";
import { deltas, summaryOf } from "../metrics/project.mjs";
import { Collector } from "../collector.mjs";
import { backfillLogHistory } from "../log-history-import.mjs";

function makeStore() {
  const db = new DatabaseSync(":memory:");
  db.exec("PRAGMA foreign_keys=ON");
  db.exec(LOG_HISTORY_SCHEMA);
  return { db, store: new LogHistoryStore({ db }) };
}

async function source() {
  const root = await mkdtemp(join(tmpdir(), "mcr-log-history-runtime-"));
  const dir = join(root, "ai-log");
  await mkdir(dir);
  return { root, dir };
}

function file({ date, sender = "claude-code", recipient = "adam", event = "answer", issue = 700, session = "s-1", tokens = null }) {
  const lines = [
    `# ${date} · ${sender} (model-test) → ${recipient}`,
    "",
    "```yaml",
    `event: ${event}`,
    `issue: ${issue}`,
    `session: ${session}`,
    ...(tokens ? ["tokens:", ...Object.entries(tokens).map(([key, value]) => `  ${key}: ${value}`)] : []),
    "```",
    "",
    "synthetic fixture body",
    "",
  ];
  return lines.join("\n");
}

async function closeAll(root, db, runtime = null) {
  if (runtime) await runtime.stop();
  db.close();
  await rm(root, { recursive: true, force: true });
}

async function waitFor(predicate, timeoutMs = 4000) {
  const until = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() >= until) throw new Error("Timed out waiting for filesystem watcher");
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
}

function content({ prompts, tokens, events, merges, reviews, basis, publishedAt }) {
  const pulls = Array.from({ length: merges }, (_, index) => ({
    state: "merged",
    reviews_current: true,
    reviews: Array.from({ length: Math.floor(reviews / Math.max(merges, 1)) }, () => ({ id: `${index}` })),
  }));
  // Add any remainder reviews on the first pull so summaryOf counts the requested total.
  if (pulls.length && reviews % pulls.length) {
    pulls[0].reviews.push(...Array.from({ length: reviews - pulls.reduce((sum, pull) => sum + pull.reviews.length, 0) }, (_, index) => ({ id: `remainder-${index}` })));
  }
  return {
    objects: {
      log_history: { complete: basis === "log-archive-v1" },
      log_events_total: events,
      gitea: { pulls, truncated: [], pending: { reviews: 0 } },
    },
    metrics: {
      "K-51": { value: prompts },
      "K-62": { value: Object.fromEntries(["claude", "codex", "ollama"].map((agent) => [agent, { tokens: agent === "claude" ? tokens : 0 }])) },
    },
    published_at: publishedAt,
  };
}

describe("log history runtime", () => {
  test("ordinary startup does not initiate a first import, but resumes an authorized checkpoint", async () => {
    const { root, dir } = await source();
    const { db, store } = makeStore();
    const runtime = new LogHistory({ store, root });
    try {
      await writeFile(join(dir, "old.md"), file({ date: "2026-10-24 10:00:00 CEST", tokens: { total: 10 } }));
      await runtime.start();
      assert.equal(store.state().started_at, null);
      assert.equal(store.report().events, 0);
      assert.equal(store.report().complete, false);
      assert.match(store.report().note, /operator must run the backup-first history import/);
      runtime.offer([]); await runtime.drain();
      assert.equal(store.state().started_at, null);
      // An operator previously began the backup-first import and then the process stopped.
      store.begin("authorized-checkpoint", 1);
      runtime.changed(); await runtime.drain();
      assert.equal(store.report().events, 1);
      assert.equal(store.report().complete, true);
    } finally { await closeAll(root, db, runtime); }
  });

  test("startup announces a completed CLI import even if reconciliation changes no archive row", async () => {
    const { root, dir } = await source();
    const { db, store } = makeStore();
    let announcements = 0;
    const runtime = new LogHistory({ store, root, onChange: () => { announcements++; } });
    try {
      await writeFile(join(dir, "imported.md"), file({ date: "2026-10-24 10:00:00 CEST", tokens: { total: 10 } }));
      await backfillLogHistory({ root, history: store });
      const generation = store.state().generation;
      await runtime.start();
      assert.equal(store.state().generation, generation);
      assert.equal(announcements, 1, "old persisted snapshots must refresh to the completed archive");
    } finally { await closeAll(root, db, runtime); }
  });

  test("the listener sees the completed CLI archive once before the first reconciliation timer tick", async (t) => {
    const now = new Date("2026-11-07T12:00:00Z");
    t.mock.timers.enable({ apis: ["Date", "setInterval"], now });
    const { root, dir } = await source();
    const { db, store } = makeStore();
    const publications = [];
    let runtime;
    try {
      await writeFile(join(dir, "imported.md"), file({ date: "2026-10-24 10:00:00 CEST", tokens: { total: 10 } }));
      const imported = await backfillLogHistory({ root, history: store });
      assert.equal(imported.complete, true);
      runtime = new LogHistory({
        store, root,
        onChange() {
          const { report, series } = runtime.view(null, now);
          publications.push({ complete: report.complete, tokens: series.totals.project.tokens.total });
        },
      });
      await runtime.start();
      assert.deepEqual(publications, [{ complete: true, tokens: 10 }]);
    } finally { await closeAll(root, db, runtime); }
  });

  test("startup publishes a completed CLI archive once when a prior drain already confirmed coverage", async () => {
    const { root, dir } = await source();
    const { db, store } = makeStore();
    let announcements = 0;
    const runtime = new LogHistory({ store, root, onChange: () => { announcements++; } });
    try {
      await writeFile(join(dir, "imported.md"), file({ date: "2026-10-24 10:00:00 CEST", tokens: { total: 10 } }));
      await backfillLogHistory({ root, history: store });
      assert.equal(await runtime.drain(), true);
      assert.equal(announcements, 1);
      assert.equal(await runtime.drain(), false);
      assert.equal(announcements, 1);
      await runtime.start();
      assert.equal(announcements, 2, "startup must add exactly one publication");
    } finally { await closeAll(root, db, runtime); }
  });

  test("history series covers the archive date range and distinguishes gaps, values, and missing usage", async () => {
    const { root, dir } = await source();
    const { db, store } = makeStore();
    try {
      await writeFile(join(dir, "first.md"), file({ date: "2026-07-01 10:00:00 CEST", sender: "codex", tokens: { input: 100, cached_input: 80, output: 20 } }), "utf8");
      await writeFile(join(dir, "last.md"), file({ date: "2026-07-03 10:00:00 CEST", tokens: null }), "utf8");
      const runtime = new LogHistory({ store, root });
      await backfillLogHistory({ root, history: store });
      await runtime.start();
      try {
        const series = historyDailySeries(store, null, new Date("2026-07-03T12:00:00.000Z"));
        assert.deepEqual(series.days, ["2026-07-01", "2026-07-02", "2026-07-03"]);
        assert.equal(series.log[0].tokens.codex, 40); // no Codex session files: the ai-log numbers stay (#948)
        assert.equal(series.log[0].gap, false);
        assert.deepEqual(series.log[1], {
          day: "2026-07-02", prompts: null,
          tokens: { claude: null, codex: null, agy: null, ollama: null },
          cached: { claude: null, codex: null, agy: null, ollama: null }, missing: 0, gap: true,
        });
        assert.equal(series.log[2].tokens.claude, null);
        assert.equal(series.log[2].missing, 1);
        assert.equal(series.log[2].gap, false);
      } finally {
        await runtime.stop();
      }
    } finally {
      await closeAll(root, db);
    }
  });

  test("project calendar uses the first commit in Berlin unless configured and counts excluded usage", async () => {
    const { root, dir } = await source();
    const { db, store } = makeStore();
    try {
      const config = start => loadConfig({ env: { MCR_PROJECT_ROOT: root, MCR_PROJECT_START: start } });
      assert.throws(() => config("2026-02-30"), /MCR_PROJECT_START/);
      for (const [day, issue] of [["2026-10-24", 1], ["2026-10-25", 2], ["2026-10-27", 3]]) {
        await writeFile(join(dir, issue + ".md"), file({ date: day + " 10:00:00 CEST", issue, tokens: { input: 30, total: 30 } }));
      }
      await backfillLogHistory({ root, history: store });
      assert.throws(() => config("2026-2-03"), /MCR_PROJECT_START/);
      const tokenStore = {
        dailyUsage: () => new Map([["2026-06-09", { agy: 400 }]]),
        codexAvailable: () => false,
        rows: () => [{ day: "2026-06-09", agent: "agy", messages: 2, input: 400, worktree: "" }],
      };
      for (const override of [undefined, "2026-10-26"]) {
        const runtime = new LogHistory({ store, root, tokenStore, projectStart: config(override).projectStart });
        const { series, report } = runtime.view(null, new Date("2026-10-27T12:00Z"), "2026-10-24T23:00Z");
        assert.equal(series.days[0], override ?? "2026-10-25");
        assert.equal(series.totals.project.tokens.total, override ? 30 : 60);
        assert.equal(series.totals.periods.all.weeks.length, override ? 1 : 2);
        assert.deepEqual(series.cost.issue_days.map(row => row.issue).sort(), override ? [3] : [2, 3]);
        assert.ok(historyCoverageSummary(report).includes(`${override ? 4 : 3} entries before project start not counted`));
      }
    } finally {
      await closeAll(root, db);
    }
  });

  test("buildMetrics uses archive usage after the recent snapshot window has evicted old events", async (t) => {
    const now = new Date("2026-11-07T12:00:00.000Z");
    t.mock.timers.enable({ apis: ["Date"], now });
    const { root, dir } = await source();
    const { db, store } = makeStore();
    const gitea = { url: "https://git.example.test", owner: "team", repo: "site" };
    const runtime = new LogHistory({ store, root, gitea });
    try {
      await writeFile(join(dir, "archive-prompt.md"), file({ date: "2026-07-01 10:00:00 CEST", sender: "adam", recipient: "codex", event: "prompt", issue: 700, session: "old-client" }), "utf8");
      await writeFile(join(dir, "archive-answer.md"), file({ date: "2026-07-01 10:01:00 CEST", issue: 700, tokens: { total: 30 } }), "utf8");
      await backfillLogHistory({ root, history: store });
      assert.equal(runtime.view(null, now).series.totals.periods[14].footer.tokens.total, null, "unscanned days have unknown usage");
      await runtime.start();
      const archive = runtime.view(null, now);
      const recentOnly = [{
        id: "recent-only", time: "2026-11-07T11:00:00.000Z", time_known: true,
        sender: "adam", recipient: "codex", event: "prompt", issue: 900,
        session: "recent", tokens: null,
      }];
      const metrics = buildMetrics({ ailog: { events: recentOnly }, gitea: null }, [], now, archive);
      assert.equal(metrics["K-51"].value, 1);
      const series = metrics["K-08"].value;
      assert.deepEqual(series.issue_repository, { base_url: gitea.url, repository: "team/site" });
      assert.equal(series.totals.project.tokens.total, 30);
      assert.equal(series.totals.periods[14].footer.tokens.total, 0, "the scan confirmed no usage in the recent window");
      assert.equal(series.totals.days.at(-1).tokens.claude, series.log[0].tokens.claude);
      assert.equal(metrics["K-60"].value["700"].agents.claude.tokens, 30);
      assert.equal(metrics["K-60"].value["900"], undefined);
      assert.equal(archive.report.events, 2);
    } finally {
      await closeAll(root, db, runtime);
    }
  });

  test("usage deltas suppress the window-to-archive baseline spike but preserve Gitea deltas", () => {
    const before = content({ prompts: 3, tokens: 50, events: 8, merges: 2, reviews: 4, basis: "log-window-v1", publishedAt: "2026-11-04T12:00:00.000Z" });
    const after = content({ prompts: 1003, tokens: 2050, events: 5008, merges: 5, reviews: 9, basis: "log-archive-v1", publishedAt: "2026-11-07T12:00:00.000Z" });
    before.summary = summaryOf(before);
    after.summary = summaryOf(after);
    const result = deltas([
      { revision: 1, published_at: before.published_at, summary: before.summary },
      { revision: 2, published_at: after.published_at, summary: after.summary },
    ], { revision: 2, published_at: after.published_at, summary: after.summary }, new Date("2026-11-07T12:00:00.000Z"));
    assert.equal(result.usage_baseline_reason, "Historical import changed the usage baseline; imported old activity is not activity today");
    assert.equal(result.values.prompts, null);
    assert.equal(result.values.log_events, null);
    assert.equal(result.values.tokens, null);
    assert.equal(result.values.merges, 3);
    assert.equal(result.values.reviews, 5);
  });

  test("archive-to-archive deltas keep usage comparisons consistent", () => {
    const before = content({ prompts: 10, tokens: 100, events: 20, merges: 1, reviews: 2, basis: "log-archive-v1", publishedAt: "2026-11-04T12:00:00.000Z" });
    const after = content({ prompts: 13, tokens: 140, events: 26, merges: 4, reviews: 7, basis: "log-archive-v1", publishedAt: "2026-11-07T12:00:00.000Z" });
    before.summary = summaryOf(before);
    after.summary = summaryOf(after);
    const result = deltas([
      { revision: 1, published_at: before.published_at, summary: before.summary },
      { revision: 2, published_at: after.published_at, summary: after.summary },
    ], { revision: 2, published_at: after.published_at, summary: after.summary }, new Date("2026-11-07T12:00:00.000Z"));
    assert.equal(result.usage_baseline_reason, undefined);
    assert.equal(result.values.prompts, 3);
    assert.equal(result.values.log_events, 6);
    assert.equal(result.values.tokens.claude, 40);
    assert.equal(result.values.merges, 3);
    assert.equal(result.values.reviews, 5);
  });

  test("collector replaces counter differences with the archive event-time window", () => {
    const before = content({ prompts: 3, tokens: 50, events: 8, merges: 2, reviews: 4, basis: "log-archive-v1", publishedAt: "2026-11-06T12:00:00.000Z" });
    const after = content({ prompts: 1003, tokens: 2050, events: 5008, merges: 5, reviews: 9, basis: "log-archive-v1", publishedAt: "2026-11-07T12:00:00.000Z" });
    before.summary = summaryOf(before); after.summary = summaryOf(after);
    const now = new Date("2026-11-07T12:00:00Z");
    const collector = new Collector({ adapters: [], intervalS: 30,
      store: { history: [{ revision: 1, published_at: before.published_at, summary: before.summary }], current: { ...after, revision: 2 } },
      logHistory: { usageDelta(since, until) {
        assert.equal(since, before.published_at); assert.equal(until, now);
        return { prompts: 2, log_events: 3, tokens: { claude: 12, codex: null, ollama: 0 }, missing_usage: { codex: 1 } };
      } },
    });
    const result = collector.deltas(now);
    assert.equal(result.values.prompts, 2, "old imports do not inflate current-period prompt counts");
    assert.equal(result.values.tokens.claude, 12);
    assert.equal(result.values.merges, 3);
    assert.match(result.usage_window_basis, /event timestamps/);
    assert.equal(result.usage_baseline_reason, undefined);
  });

  test("a missing source retains the completed archive and exposes the failure in its chart provenance", async () => {
    const { root, dir } = await source();
    const { db, store } = makeStore();
    const runtime = new LogHistory({ store, root });
    try {
      await writeFile(join(dir, "archived.md"), file({ date: "2026-10-24 10:00:00 CEST", tokens: { total: 20 } }));
      await backfillLogHistory({ root, history: store });
      await runtime.start();
      await rm(dir, { recursive: true, force: true });
      runtime.changed(); await runtime.drain();
      const view = runtime.view(null, new Date("2026-11-07T12:00:00Z"));
      assert.equal(view.report.events, 1);
      assert.equal(view.report.complete, true);
      assert.match(view.report.error, /ingestion failed/);
      assert.equal(view.series.history.error, view.report.error);
      const metrics = buildMetrics({ ailog: { events: [], quality: {} } }, [], new Date(), view);
      assert.equal(metrics["K-51"].value, 0);
      assert.match(metrics["K-51"].basis, /Durable metadata archive/);
      assert.equal(metrics["K-51"].incomplete, view.report.error);
    } finally { await closeAll(root, db, runtime); }
  });

  test("bootstrap, explicit reconciliation, repeated starts, and stop preserve idempotence", async (t) => {
    const { root, dir } = await source();
    const { db, store } = makeStore();
    const runtime = new LogHistory({ store, root });
    try {
      const intervals = [];
      const setIntervalImpl = globalThis.setInterval;
      t.mock.method(globalThis, "setInterval", (callback, delay, ...args) => {
        const timer = setIntervalImpl(callback, delay, ...args);
        intervals.push(timer);
        return timer;
      });
      await writeFile(join(dir, "initial.md"), file({ date: "2025-01-01 10:00:00 CET", tokens: { total: 10 } }), "utf8");
      let parsedRows = 0;
      const normalize = store.normalize.bind(store);
      store.normalize = (record) => { parsedRows++; return normalize(record); };

      await backfillLogHistory({ root, history: store });
      await runtime.start();
      assert.equal(store.report().complete, true);
      assert.equal(store.report().events, 1);
      const initialParsedRows = parsedRows;

      await writeFile(join(dir, "old-added-later.md"), file({ date: "2024-01-01 10:00:00 CET", tokens: { total: 25 } }), "utf8");
      runtime.changed();
      await runtime.drain();
      assert.equal(store.report().events, 2, "explicit reconciliation finds an older filename outside the live window");
      assert.equal(store.report().first_day, "2024-01-01");
      assert.equal(parsedRows, initialParsedRows + 1);
      const afterChange = store.state().generation;
      const afterChangeParsed = parsedRows;

      await backfillLogHistory({ root, history: store });
      await runtime.start();
      runtime.changed();
      await runtime.drain();
      assert.equal(store.state().generation, afterChange);
      assert.equal(parsedRows, afterChangeParsed, "unchanged metadata is not reparsed on restart/reconciliation");

      const watcher = runtime.watcher;
      assert.ok(watcher, "runtime watches the synthetic source directory");
      let watcherClosed = false;
      if (watcher) {
        const close = watcher.close.bind(watcher);
        watcher.close = () => { watcherClosed = true; return close(); };
      }
      const reconcileTimers = [...intervals];
      const clearedIntervals = new Set();
      const clearIntervalImpl = globalThis.clearInterval;
      t.mock.method(globalThis, "clearInterval", (timer) => {
        if (reconcileTimers.includes(timer)) clearedIntervals.add(timer);
        return clearIntervalImpl(timer);
      });

      const generationBeforeStop = store.state().generation;
      watcher.emit("change", "rename", "synthetic-pending.md");
      await waitFor(() => runtime.watchTimer !== null);
      const watchTimer = runtime.watchTimer;
      let clearedTimeout = false;
      const clearTimeoutImpl = globalThis.clearTimeout;
      t.mock.method(globalThis, "clearTimeout", (timer) => {
        if (timer === watchTimer) clearedTimeout = true;
        return clearTimeoutImpl(timer);
      });
      await runtime.stop();
      assert.equal(watcherClosed, true);
      assert.deepEqual([...clearedIntervals].sort(), [...reconcileTimers].sort(), "stop clears every interval created by repeated starts");
      assert.equal(clearedTimeout, true);
      await writeFile(join(dir, "pending-after-stop.md"), file({ date: "2023-01-01 10:00:00 CET", tokens: { total: 99 } }), "utf8");
      runtime.changed();
      await new Promise((resolve) => setTimeout(resolve, 1100));
      assert.equal(store.state().generation, generationBeforeStop, "aborted runtime performs no follow-up writes");
      assert.equal(store.report().events, 2);
    } finally {
      await closeAll(root, db, runtime);
    }
  });
});

describe("Day folders beside the older layout (issue 2704)", () => {
  for (const linked of [false, true]) test(`moving the archive into day folders keeps entries and token sums and counts no rename${linked ? " (ai-log as a link)" : ""}`, async () => {
    const { root, dir } = await source();
    if (linked) {
      await rename(dir, join(root, "volume"));
      await symlink(join(root, "volume"), dir);
    }
    const { db, store } = makeStore();
    try {
      const names = ["20261023-100000-claude-code-adam.md", "20261024-100000-claude-code-adam.md"];
      await writeFile(join(dir, names[0]), file({ date: "2026-10-23 10:00:00 CEST", session: "s-1", tokens: { total: 5 } }));
      await writeFile(join(dir, names[1]), file({ date: "2026-10-24 10:00:00 CEST", session: "s-2", tokens: { total: 7 } }));
      // The newer entry is in its day folder from the start, the older one is moved after the first import.
      await mkdir(join(dir, "2026", "10", "24"), { recursive: true });
      await rename(join(dir, names[1]), join(dir, "2026", "10", "24", names[1]));
      await backfillLogHistory({ root, history: store });
      const before = { report: store.report(), usage: store.usage([]) };
      assert.equal(before.report.events, 2);
      await mkdir(join(dir, "2026", "10", "23"), { recursive: true });
      await rename(join(dir, names[0]), join(dir, "2026", "10", "23", names[0]));
      await backfillLogHistory({ root, history: store, rescan: true });
      assert.equal(store.report().events, before.report.events);
      assert.deepEqual(store.report().skip_reasons, before.report.skip_reasons);
      assert.deepEqual(store.usage([]), before.usage);
    } finally {
      await closeAll(root, db);
    }
  });

  test("a new entry in today's day folder is seen by the watcher", async () => {
    const { root, dir } = await source();
    const { db, store } = makeStore();
    const [year, month, day] = dayOf(new Date().toISOString()).split("-");
    const today = join(dir, year, month, day);
    await mkdir(today, { recursive: true });
    let runtime = null;
    try {
      await backfillLogHistory({ root, history: store });
      runtime = new LogHistory({ store, root });
      await runtime.start();
      const entry = join(today, `${year}${month}${day}-000000-claude-code-adam.md`);
      // Written again if the first event came before the system watcher was armed; the pause outlasts the debounce.
      for (let attempt = 0; attempt < 4 && store.report().events === 0; attempt++) {
        await writeFile(entry, file({ date: `${year}-${month}-${day} 00:00:00 CET` }));
        await waitFor(() => store.report().events === 1, 2500).catch(() => {});
      }
      assert.equal(store.report().events, 1);
      assert.ok(runtime.dayWatchers.has(await realpath(today)), "today's folder is watched");
    } finally {
      await closeAll(root, db, runtime);
    }
  });
});
