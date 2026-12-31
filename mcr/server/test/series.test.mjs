// Tests for the daily series of the dashboard (K-08, issue #46): calendar days in Europe/Berlin, missing sources are
// null, entries outside the range or without a time do not count.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { dailySeries, dayOf, dayRange, logSeries } from "../metrics/series.mjs";
import { buildMetrics } from "../metrics/index.mjs";
import { DEFAULT_TOKEN_LABELS, formatAgentTokenSummary } from "../../frontend/scripts/views/dashboard.js";

const now = new Date("2026-10-25T20:00:00Z");

describe("Days (K-08)", () => {
  test("the calendar day is the one in Europe/Berlin, also across the change of the clock", () => {
    assert.equal(dayOf("2026-10-24T22:30:00Z"), "2026-10-25", "00:30 CEST is already the next day");
    assert.equal(dayOf("2026-10-25T22:30:00Z"), "2026-10-25", "23:30 CET is still the same day");
    assert.equal(dayOf(null), null);
    assert.equal(dayOf("no time"), null);
    const days = dayRange(now, 14);
    assert.equal(days.length, 14);
    assert.equal(new Set(days).size, 14);
    assert.deepEqual([days[0], days.at(-1)], ["2026-10-12", "2026-10-25"]);
  });
});

describe("Daily series (K-08)", () => {
  const events = [
    { sender: "adam", event: "prompt", time: "2026-10-25T08:00:00+02:00", tokens: null },
    { sender: "claude-code", event: "answer", time: "2026-10-25T08:05:00+02:00", tokens: { input: 10, output: 5, cache_read: 999 } },
    { sender: "codex", event: "answer", time: "2026-10-24T09:00:00+02:00", tokens: { input: 100, cached_input: 90, output: 1 } },
    { sender: "claude-code", event: "prompt", time: "2026-10-25T08:06:00+02:00", tokens: null },
    { sender: "claude-code", model: "qwen3-coder-next:q4_K_M", event: "answer", time: "2026-10-25T08:07:00+02:00", tokens: { input: 7, output: 3 } },
    { sender: "adam", event: "prompt", time: null, tokens: null },
    { sender: "adam", event: "prompt", time: "2026-09-01T08:00:00+02:00", tokens: null },
  ];
  const gitea = {
    pulls: [{ state: "merged", merged_at: "2026-10-25T10:00:00Z" }, { state: "open", merged_at: null }],
    issues: [{ state: "closed", created_at: "2026-10-24T10:00:00Z", closed_at: "2026-10-25T11:00:00Z" }],
    runs: [{ status: "completed", conclusion: "success", completed_at: "2026-10-25T10:00:00Z" }, { status: "completed", conclusion: "failure", completed_at: "2026-10-25T10:10:00Z" }, { status: "running", conclusion: null }],
  };
  test("client prompts and tokens per agent; a local model counts as Ollama; delegations and old or timeless entries do not count", () => {
    const { log } = dailySeries(events, null, now);
    const today = log.at(-1);
    const yesterday = log.at(-2);
    assert.deepEqual([today.day, today.prompts, today.tokens], ["2026-10-25", 1, { claude: 15, codex: 0, agy: null, ollama: 10 }]);
    // Without readable Codex session files (#948) the ai-log numbers stay, so every view agrees.
    assert.deepEqual(yesterday.tokens, { claude: 0, codex: 11, agy: null, ollama: 0 });
    // With them, Codex usage comes from the session files only and the ai-log tokens of Codex are ignored.
    assert.deepEqual(logSeries(events, ["2026-10-24"], true)[0].tokens, { claude: 0, codex: 0, agy: null, ollama: 0 });
    // When agy is connected, days without agy records initialize to 0.
    assert.deepEqual(logSeries(events, ["2026-10-24"], true, { agyConnected: true })[0].tokens, { claude: 0, codex: 0, agy: 0, ollama: 0 });
    assert.equal(log.reduce((sum, d) => sum + d.prompts, 0), 1);
  });

  test("merges, issues and completed runs per day; a missing source is null, missing runs too", () => {
    const series = dailySeries(null, gitea, now);
    assert.equal(series.log, null);
    const today = series.gitea.at(-1);
    assert.deepEqual([today.merged, today.closed, today.opened, today.runs], [1, 1, 0, { success: 1, failure: 1, other: 0 }]);
    assert.equal(series.gitea.at(-2).opened, 1);
    assert.equal(dailySeries(null, { ...gitea, runs: null }, now).gitea.at(-1).runs, null);
  });

  test("an answer without usage data is counted as missing, never as zero tokens", () => {
    const { log } = dailySeries([{ sender: "claude-code", event: "answer", time: "2026-10-25T09:00:00+02:00", tokens: null }, { sender: "claude-code", event: "answer", time: "2026-10-25T09:05:00+02:00", tokens: { input: 10, output: 1 } }], null, now);
    assert.deepEqual([log.at(-1).tokens.claude, log.at(-1).missing], [11, 1]);
  });

  test("fallback logSeries keeps cached null for every agent, never zero (#2297)", () => {
    const { log } = dailySeries(events, null, now);
    for (const day of log) assert.deepEqual(day.cached, { claude: null, codex: null, agy: null, ollama: null });
  });

  test("recent-series fallback preserves null for disconnected agy days and formats a never-connected source as 'not connected' (#2298)", () => {
    const disconnected = { agy: { connected: false, has_imported: false, state: "not connected", status: "not connected" } };
    const fallback = dailySeries([], null, now);
    assert.ok(fallback.log.every((day) => day.tokens.agy === null));
    const summary = formatAgentTokenSummary(fallback.log, DEFAULT_TOKEN_LABELS, disconnected);
    assert.ok(summary.includes("agy (Gemini) not connected"), summary);
    assert.equal(summary.includes("not connected now"), false, summary);

    // Pre-import buildMetrics fallback with an incomplete archive and disconnected agy source.
    const metrics = buildMetrics(
      { ailog: { events: [] }, gitea: null },
      [],
      now,
      {
        report: { complete: false, note: "History import in progress" },
        series: null,
        usage: null,
        tokenSources: { agy: disconnected.agy, diagnostics: [] },
      },
    );
    const k08 = metrics["K-08"].value;
    assert.ok(k08.log.every((day) => day.tokens.agy === null));
    const k08Summary = formatAgentTokenSummary(k08.log, DEFAULT_TOKEN_LABELS, k08.sources);
    assert.ok(k08Summary.includes("agy (Gemini) not connected"), k08Summary);
    assert.equal(k08Summary.includes("not connected now"), false, k08Summary);

    // Connected agy before history import completes still shows 0 fresh on quiet days.
    const connectedMetrics = buildMetrics(
      { ailog: { events: [] }, gitea: null },
      [],
      now,
      {
        report: { complete: false, note: "History import in progress" },
        series: null,
        usage: null,
        tokenSources: { agy: { connected: true, has_imported: false, state: "connected", status: "connected" }, diagnostics: [] },
      },
    );
    assert.ok(connectedMetrics["K-08"].value.log.every((day) => day.tokens.agy === 0));
    assert.ok(
      formatAgentTokenSummary(connectedMetrics["K-08"].value.log, DEFAULT_TOKEN_LABELS, connectedMetrics["K-08"].value.sources)
        .includes("agy (Gemini) 0 fresh"),
    );

    // A day with an actual agy ai-log event keeps its counted tokens while other disconnected days remain null.
    const withAgyEvent = dailySeries(
      [{ sender: "agy", event: "answer", time: "2026-10-25T09:00:00+02:00", tokens: { input: 20, output: 5 } }],
      null,
      now,
    );
    assert.equal(withAgyEvent.log.at(-1).tokens.agy, 25);
    assert.equal(withAgyEvent.log.at(-2).tokens.agy, null);
    assert.ok(
      formatAgentTokenSummary(withAgyEvent.log, DEFAULT_TOKEN_LABELS, disconnected)
        .includes("agy (Gemini) 25 fresh (not connected now)"),
    );
  });
});

describe("Calendar days across the change of the clock (K-08)", () => {
  test("spring and autumn near midnight: consecutive dates, none skipped or repeated", () => {
    assert.deepEqual(dayRange(new Date("2026-03-30T22:30:00Z"), 4), ["2026-03-28", "2026-03-29", "2026-03-30", "2026-03-31"]);
    assert.deepEqual(dayRange(new Date("2026-10-25T22:30:00Z"), 3), ["2026-10-23", "2026-10-24", "2026-10-25"]);
    assert.deepEqual(dayRange(new Date("2026-10-25T23:30:00Z"), 3), ["2026-10-24", "2026-10-25", "2026-10-26"]);
  });
});

test("days before an incomplete runs sweep, and its cut-off first day, are unknown, not zero (#1287)", async () => {
  const { dayRange, giteaSeries } = await import("../metrics/series.mjs");
  const days = dayRange(new Date("2026-11-14T12:00:00Z"), 4);
  const runs = [{ status: "completed", conclusion: "success", completed_at: "2026-11-13T10:00:00Z" }];
  const partial = giteaSeries({ pulls: [], issues: [], runs, truncated: ["runs"] }, days);
  assert.deepEqual(partial.map((d) => d.runs && d.runs.success), [null, null, null, 0]);
  const complete = giteaSeries({ pulls: [], issues: [], runs, truncated: [] }, days);
  assert.deepEqual(complete.map((d) => d.runs.success), [0, 0, 1, 0]);
});

test("chart, K-62 and the summary share one token total per agent (#1291)", async () => {
  const { agreeWithSeries } = await import("../log-history.mjs");
  const { summaryOf } = await import("../metrics/project.mjs");
  const usage = { totals: { agents: { claude: { tokens: 10, entries_with_usage: 1 }, codex: { tokens: 5 }, agy: { tokens: null }, ollama: { tokens: null } } } };
  const series = { log: [{ tokens: { claude: 10, codex: 90, agy: 12, ollama: 0 } }, { tokens: { claude: 7, codex: 40, agy: 8, ollama: null } }, { tokens: { claude: null, codex: null, agy: null, ollama: null } }] };
  const agreed = agreeWithSeries(usage, series);
  const chartTotal = (agent) => series.log.reduce((sum, day) => sum + (day.tokens[agent] ?? 0), 0);
  const k62 = agreed.totals.agents;
  const summary = summaryOf({ metrics: { "K-62": { value: k62 } } }).tokens;
  for (const agent of ["claude", "codex", "agy", "ollama"]) assert.equal(k62[agent].tokens, chartTotal(agent), agent);
  assert.deepEqual(summary, { claude: 17, codex: 130, agy: 20, ollama: 0 });
  assert.equal(k62.claude.entries_with_usage, 1, "other fields stay");
  assert.equal(agreeWithSeries(usage, null), usage);
});
