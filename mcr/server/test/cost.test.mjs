// Estimated cost (#948): price table, local models, unpriced models, per-issue table; no message text involved.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { historyDailySeries } from "../log-history-series.mjs";
import { buildCost, tokenTotals, normalize, priceOf, PRICE_TABLE } from "../cost.mjs";
import { agyCoveredDays, agyGenerationKeys, agyRowCoversDay } from "../token-sources.mjs";

const table = { version: "t", currency: "USD", unit: "per million tokens", note: "n", models: {
  priced: { input: 2, output: 10, cache_write: 2.5, cache_read: 0.1 },
  empty: { input: null, output: null, cache_write: null, cache_read: null },
} };
const days = ["2026-11-01", "2026-11-02", "2026-11-03", "2026-11-04", "2026-11-05", "2026-11-06", "2026-11-07", "2026-11-08", "2026-11-09"];

describe("price table", () => {
  test("is versioned and every entry is either complete or empty with a reason", () => {
    assert.match(PRICE_TABLE.version, /^\d{4}-\d{2}-\d{2}$/);
    for (const [model, p] of Object.entries(PRICE_TABLE.models)) {
      const rates = ["input", "output", "cache_write", "cache_read"].map((k) => p[k]);
      assert.ok(rates.every((r) => r === null) ? Boolean(p.reason) : rates.every((r) => r >= 0), model);
    }
  });
  test("prices per million tokens; local electricity is separate; unknown or empty models have no price", () => {
    const u = normalize("claude", { input: 1e6, output: 1e6, cache_creation: 1e6, cache_read: 1e6 });
    assert.equal(priceOf("claude", "priced", u, table).usd, 2 + 10 + 2.5 + 0.1);
    assert.equal(priceOf("ollama", "qwen:7b", u, table).usd, null);
    assert.equal(priceOf("claude", "other", u, table).usd, null);
    assert.equal(priceOf("claude", "empty", u, table).usd, null);
    assert.equal(priceOf("claude", "empty", normalize("claude", {}), table).usd, 0);
  });
  test("uses the supplied provider rates and falls back only for null cache writes", () => {
    const usage = { input: 1e6, output: 1e6, cache_write: 1e6, cache_read: 1e6 };
    assert.equal(priceOf("claude", "claude-fable-5-2", usage).usd, 58.2);
    assert.equal(priceOf("codex", "gpt-6.3-astra", usage).usd, 56.4);
    assert.equal(priceOf("agy", "gemini-3.8-flash", usage).usd, 5.325);
    assert.ok(Math.abs(priceOf("agy", "gemini-2.5-flash", usage).usd - 2.83) < 1e-10);
  });

  test("Gemini 4 Neon uses standard rates and placeholders stay unknown", () => {
    const usage = { input: 2e6, output: 1e6, cache_read: 3e6 };
    assert.equal(priceOf("agy", "gemini-4-neon", usage).usd, 21.45);
    assert.equal(priceOf("agy", "MODEL_PLACEHOLDER_1", usage).usd, null);
  });

  test("OpenAI input includes the cached part", () => {
    assert.deepEqual(normalize("codex", { input: 100, cached_input: 40, output: 5 }), { input: 60, output: 5, cache_write: 0, cache_read: 40 });
  });
});

describe("buildCost", () => {
  const logRows = [
    { day: "2026-11-09", agent: "claude", model: "priced", issue: 5, input: 1e6, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
    { day: "2026-11-09", agent: "claude", model: "priced", issue: null, input: 1e6, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
    { day: "2026-11-08", agent: "codex", model: "empty", issue: 6, input: 100, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
    { day: "2026-11-08", agent: "ollama", model: "qwen:7b", issue: 5, input: 500, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
    { day: "2026-11-01", agent: "claude", model: "priced", issue: 9, input: 1e6, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
  ];
  const sourceRows = [{ day: "2026-11-09", agent: "codex", model: "empty", worktree: "5b", input: 300, output: 0, cache_read: 0, cache_creation: 0 }];

  test("prices each usage day through the inclusive Gemini cutoff and leaves undated rates unchanged", () => {
    const dates = ["2026-12-31", "2027-01-01"];
    for (const [model, expected] of [
      ["gemini-3.8-flash", [5.325, 10.65]],
      ["gemini-3.6-flash", [5.325, 10.65]],
      ["gemini-3-flash-preview", [4.05, 4.05]],
    ]) {
      const rows = dates.map(day => ({ day, agent: "agy", model, issue: 1, input: 1e6, output: 1e6, cache_read: 1e6, cache_creation: 1e6 }));
      const { log, issues } = buildCost({ days: dates, logRows: rows, sourceRows: [] });
      assert.deepEqual(log.map(day => day.usd.agy), expected, model);
      assert.equal(issues.rows[0].usd, expected[0] + expected[1], model);
    }
  });

  test("electricity counts short intervals once per active day, including activity without tokens", () => {
    const activity = new Map([
      [days[0], ["10:15", "10:00", "12:00", "12:15"].map(t => `${days[0]}T${t}:00Z`)],
      [days[1], [`${days[1]}T10:00:00Z`]],
    ]);
    const { log } = buildCost({ days, logRows, sourceRows: [], activity });
    assert.equal(log[0].energy.busy, 0.5);
    assert.equal(log[0].energy.idle, 23.5);
    assert.equal(log[0].energy.busy_kwh, 0.15);
    assert.equal(log[0].energy.idle_kwh, 1.41);
    assert.ok(Math.abs(log[0].energy.kwh - 1.56) < 1e-10);
    assert.ok(Math.abs(log[0].energy.eur - 0.546) < 1e-10);
    assert.ok(Math.abs(log[0].usd.ollama - 0.6006) < 1e-10);
    assert.equal(log[1].energy.idle, 24);
    assert.equal(log[1].usd.ollama, 1.44 * 0.35 * 1.1);
    assert.equal(log[2].energy, null);
    assert.equal(log[2].usd.ollama, 0);
  });

  test("per day cost, unpriced days are unknown not zero, no activity means no electricity charge", () => {
    const cost = buildCost({ days, logRows, sourceRows, codexFromSources: true, table });
    assert.equal(cost.estimated, true);
    const by = Object.fromEntries(cost.log.map((d) => [d.day, d]));
    assert.equal(by["2026-11-09"].usd.claude, 4);
    assert.equal(by["2026-11-09"].usd.codex, null);
    assert.equal(by["2026-11-09"].unpriced.codex, 300);
    assert.equal(by["2026-11-08"].usd.ollama, 0);
    assert.equal(by["2026-11-08"].usd.codex, 0); // the ai-log Codex row is ignored while sources exist
    assert.equal(cost.prices.version, "t");
  });

  test("local GPU inclusive input excludes cache hits in per-issue resource counts", () => {
    const gpu = { day: days.at(-1), agent: "ollama", model: "gpu", issue: 5, input: 100, cached_input: 72, cache_read: 0, output: 9 };
    const cost = buildCost({ days, logRows: [gpu], sourceRows: [], codexFromSources: false });
    assert.equal(cost.issues.rows[0].tokens, 37);
    assert.equal(cost.issues.rows[0].usd, 0);
  });

  test("without Codex sources the ai-log Codex row is kept", () => {
    const cost = buildCost({ days, logRows, sourceRows: [], codexFromSources: false, table });
    assert.equal(cost.log.find((d) => d.day === "2026-11-08").usd.codex, null);
  });

  test("issue detail combines models within one day and agent, including history outside the summary", () => {
    const rows = [
      { day: days[0], issue: 9, agent: "claude", model: "priced", input: 1e6 },
      { day: days[0], issue: 9, agent: "claude", model: "empty", cache_read: 50 },
      { day: days[0], issue: 9, agent: "codex", model: "priced", input: 1e6 },
      { day: days[1], issue: 9, agent: "claude", model: "priced", output: 1e6 },
      { day: days[1], agent: "ollama", input: 20 },
    ];
    const cost = buildCost({ days, logRows: rows, sourceRows: [], table });
    assert.deepEqual(cost.issues.rows, []);
    assert.deepEqual(cost.issue_days, [
      { day: days[0], issue: 9, agent: "claude", tokens: 1e6, usd: 2, price_unknown: true },
      { day: days[0], issue: 9, agent: "codex", tokens: 1e6, usd: 2, price_unknown: false },
      { day: days[1], issue: 9, agent: "claude", tokens: 1e6, usd: 10, price_unknown: false },
      { day: days[1], issue: null, agent: "ollama", tokens: 20, usd: 0, price_unknown: false },
    ]);
  });

  test("top issues cover the last 7 days, map worktrees to issues and keep unassigned apart", () => {
    const cost = buildCost({ days, logRows, sourceRows, codexFromSources: true, table });
    assert.equal(cost.issues.since, "2026-11-03");
    const rows = Object.fromEntries(cost.issues.rows.map((r) => [r.issue, r]));
    assert.equal(rows[9], undefined); // 8 days ago
    assert.equal(rows[5].tokens, 1e6 + 500 + 300);
    assert.equal(rows[5].usd, 2);
    assert.equal(rows[5].unpriced, 300);
    assert.deepEqual(Object.keys(rows[5].agents).sort(), ["claude", "codex", "ollama"]);
    assert.equal(cost.issues.unassigned.tokens, 1e6);
    assert.ok(!JSON.stringify(cost).includes("worktree"));
  });

  test("agy (Gemini) prices known models from PRICE_TABLE, ignores extra counters and marks unknown models price unknown", () => {
    const known = normalize("agy", { input: 1e6, cache_read: 1e6, output: 1e6, agy_f6: 500000, agy_f9: 500000, agy_f10: 500000 });
    assert.deepEqual(known, { input: 1e6, output: 1e6, cache_write: 0, cache_read: 1e6 });
    assert.equal(priceOf("agy", "gemini-2.5-pro", known, PRICE_TABLE).usd, 1.25 + 10 + 0.125);
    assert.deepEqual(priceOf("agy", "MODEL_PLACEHOLDER_UNKNOWN", known, PRICE_TABLE), { usd: null, reason: "price unknown" });

    const agySources = [
      { day: "2026-11-08", agent: "agy", model: "gemini-2.5-flash", worktree: "", input: 1e6, output: 1e6, cache_read: 1e6, cache_creation: 0 },
      { day: "2026-11-09", agent: "agy", model: "MODEL_PLACEHOLDER_UNKNOWN", worktree: "", input: 400, output: 100, cache_read: 900, cache_creation: 0 },
    ];
    const cost = buildCost({ days, logRows: [], sourceRows: agySources, codexFromSources: true, table: PRICE_TABLE });
    const by = Object.fromEntries(cost.log.map((d) => [d.day, d]));
    assert.equal(Number(by["2026-11-08"].usd.agy.toFixed(6)), 2.83);
    assert.equal(by["2026-11-08"].unpriced.agy, 0);
    assert.equal(by["2026-11-09"].usd.agy, null);
    assert.deepEqual(by["2026-11-09"].unknown_models.agy, ["MODEL_PLACEHOLDER_UNKNOWN"]);
    assert.equal(by["2026-11-09"].unpriced.agy, 500);
    assert.equal(by["2026-11-09"].price_unknown.agy, true);
    assert.equal(by["2026-11-08"].price_unknown.agy, false);
  });

  test("mixed day with priced input tokens and cached-only tokens from an unknown model keeps price_unknown flag (#2298)", () => {
    const mixedSources = [
      { day: "2026-11-09", agent: "agy", model: "gemini-2.5-flash", worktree: "", input: 100, output: 0, cache_read: 0, cache_creation: 0 },
      { day: "2026-11-09", agent: "agy", model: "MODEL_UNKNOWN_CACHED_ONLY", worktree: "", input: 0, output: 0, cache_read: 500, cache_creation: 0 },
      { day: "2026-11-08", agent: "agy", model: "MODEL_UNKNOWN_CACHED_ONLY", worktree: "", input: 0, output: 0, cache_read: 500, cache_creation: 0 },
    ];
    const cost = buildCost({ days, logRows: [], sourceRows: mixedSources, codexFromSources: true, table: PRICE_TABLE });
    const by = Object.fromEntries(cost.log.map((d) => [d.day, d]));
    // Mixed day: lower bound is 100 * $0.30 / 1e6 = 0.00003, fresh unpriced is 0, but price_unknown MUST stay true!
    assert.equal(Number(by["2026-11-09"].usd.agy.toFixed(8)), 0.00003);
    assert.equal(by["2026-11-09"].unpriced.agy, 0);
    assert.equal(by["2026-11-09"].unpriced_tokens.agy, 500);
    assert.equal(by["2026-11-09"].price_unknown.agy, true);
    // Cached-only unpriced day with no priced tokens stays usd: null and price_unknown: true.
    assert.equal(by["2026-11-08"].usd.agy, null);
    assert.equal(by["2026-11-08"].unpriced_tokens.agy, 500);
    assert.equal(by["2026-11-08"].price_unknown.agy, true);
  });

  test("agy cost precedence: conversation source wins on overlapping days, covered generations are excluded, log-only days fall back (#2298)", () => {
    const covered = new Set(agyGenerationKeys({ request_id: "req-overlap-1" }));
    const agyLogRows = [
      { day: "2026-11-09", agent: "agy", model: "gemini-2.5-flash", issue: null, input: 100, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
      { day: "2026-11-08", agent: "agy", model: "gemini-2.5-flash", issue: null, input: 100, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0, request_id: "req-overlap-1" },
      { day: "2026-11-07", agent: "agy", model: "gemini-2.5-flash", issue: null, input: 200, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
    ];
    const agySourceRows = [
      { day: "2026-11-09", agent: "agy", model: "gemini-2.5-flash", worktree: "", input: 100, output: 0, cache_read: 0, cache_creation: 0 },
    ];
    const cost = buildCost({ days, logRows: agyLogRows, sourceRows: agySourceRows, codexFromSources: true, agyCoveredGenerations: covered, table: PRICE_TABLE });
    const by = Object.fromEntries(cost.log.map((d) => [d.day, d]));
    assert.equal(Number(by["2026-11-09"].usd.agy.toFixed(8)), 0.00003, "same-day overlap counted once from conversation source");
    assert.equal(by["2026-11-08"].usd.agy, 0, "covered generation in ai-log is not counted again");
    assert.equal(Number(by["2026-11-07"].usd.agy.toFixed(8)), 0.00006, "log-only day falls back to ai-log");
  });

  test("agy conversation row with only raw counter f6 covers its day in cost just like usage (#2298)", () => {
    const f6OnlyRow = {
      day: "2026-11-09",
      agent: "agy",
      model: "gemini-2.5-flash",
      worktree: "",
      input: 0,
      output: 0,
      cache_read: 0,
      cache_creation: 0,
      messages: 1,
      agy_f6: 24,
    };
    const f6NoMessages = {
      day: "2026-11-08",
      agent: "agy",
      model: "gemini-2.5-flash",
      worktree: "",
      input: 0,
      output: 0,
      cache_read: 0,
      cache_creation: 0,
      agy_f6: 12,
    };
    assert.equal(agyRowCoversDay(f6OnlyRow), true);
    assert.equal(agyRowCoversDay(f6NoMessages), true);
    assert.deepEqual([...agyCoveredDays([f6OnlyRow, f6NoMessages])].sort(), ["2026-11-08", "2026-11-09"]);

    const sameDayLog = [
      { day: "2026-11-09", agent: "agy", model: "gemini-2.5-flash", issue: null, input: 100, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
      { day: "2026-11-08", agent: "agy", model: "gemini-2.5-flash", issue: null, input: 100, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
      { day: "2026-11-07", agent: "agy", model: "gemini-2.5-flash", issue: null, input: 100, output: 0, cache_read: 0, cache_creation: 0, cached_input: 0 },
    ];
    const cost = buildCost({ days, logRows: sameDayLog, sourceRows: [f6OnlyRow, f6NoMessages], codexFromSources: true, table: PRICE_TABLE });
    const by = Object.fromEntries(cost.log.map((d) => [d.day, d]));
    assert.equal(by["2026-11-09"].usd.agy, 0, "raw-counter-only conversation row suppresses same-day ai-log cost");
    assert.equal(by["2026-11-08"].usd.agy, 0, "raw-counter-only conversation row without messages suppresses same-day ai-log cost");
    assert.equal(Number(by["2026-11-07"].usd.agy.toFixed(8)), 0.00003, "uncovered day still falls back to ai-log");
  });
});

test("ISO weeks use the chart calendar and period, including the 53rd week at year end", () => {
  const calendar = Array.from({ length: 20 }, (_, i) => new Date(Date.UTC(2026, 11, 20 + i)).toISOString().slice(0, 10));
  const log = calendar.map((day, i) => ({ day, tokens: { claude: (i + 1) * 1e6, codex: 0 } }));
  const cost = buildCost({ days: calendar, table, sourceRows: [],
    logRows: log.map(({ day, tokens }) => ({ day, agent: "claude", model: "priced", input: tokens.claude })) });
  const result = tokenTotals(log, cost.log);
  assert.deepEqual(result.periods[14].weeks.map(row => row.label),
    ["2027-W01 · 04.01.–10.01.", "2026-W53 · 28.12.–03.01.", "2026-W52 · 21.12.–27.12."]);
  assert.equal(result.periods[14].weeks[2].tokens.claude, 15e6);
  assert.equal(result.days[0].label, "2027-01-08");
  assert.equal(result.days[0].tokens.codex, 0);
  assert.equal(result.days[0].usd.codex, 0);
  for (const limit of [14, 20]) {
    const { weeks, footer } = result.periods[limit] ?? result.periods.all;
    for (const [metric, chart] of [["tokens", log], ["usd", cost.log]]) {
      const expected = chart.slice(-limit).reduce((sum, day) => sum + day[metric].claude, 0);
      assert.equal(footer[metric].total, expected);
      for (const rows of [weeks, result.days.slice(0, limit)]) {
        assert.equal(rows.reduce((sum, row) => sum + row[metric].total, 0), expected);
      }
      if (limit === 20) assert.equal(result.project[metric].total, expected);
    }
  }
});

test("only complete source coverage makes a day without records idle", () => {
  const [first, start, idle, after] = days;
  const history = { report: () => ({ first_day: first }), dailyRows: () => [] };
  const sources = new Map([[start, { codex: 1, agy: 2 }]]);
  const scans = { archive: after, claude: after, codex: idle, agy: after };
  const log = (scanDays, connected = true) => historyDailySeries(history, null, new Date(after + "T12:00Z"),
    sources, true, { scanDays, agySource: { connected } }).log;
  const rows = log(scans);
  assert.deepEqual(rows.map(row => row.gap), [true, false, false, true]);
  assert.deepEqual(rows.map(row => row.idle), [false, false, true, false]);
  assert.deepEqual(rows[2].tokens, { claude: 0, codex: 0, agy: 0, ollama: 0 });
  assert.equal(rows[2].prompts, 0);
  const failures = Object.keys(scans).map(agent => log({ ...scans, [agent]: null })[2]);
  for (const row of [rows[0], rows[3], log(scans, false)[2], ...failures]) {
    assert.equal(row.gap, true);
    assert.equal(row.idle, false);
    assert.equal(row.prompts, null);
  }
});

test("scanned idle days contribute zero only inside each readable source range", () => {
  const [first, start, idle, end, after] = days;
  const history = { report: () => ({ first_day: first }), dailyRows: () => [] };
  const sources = new Map([[start, { codex: 1e6, agy: 1e6 }]]);
  const scanDays = { archive: after, codex: end, agy: null };
  const series = historyDailySeries(history, null, new Date(after + "T12:00Z"), sources, true, { scanDays });
  const cost = buildCost({ days: series.days, table, logRows: [], codexFromSources: true,
    sourceRows: ["codex", "agy"].map(agent => ({ day: start, agent, model: "priced", input: 1e6 })) });
  const totals = tokenTotals(series.log, cost.log);
  assert.deepEqual(series.log.map(day => day.tokens.codex), [null, 1e6, 0, 0, null]);
  assert.deepEqual(series.log.map(day => day.tokens.agy), [null, 1e6, null, null, null]);
  assert.deepEqual(totals.project.unknownDays, { agy: 4, codex: 2 });
  const empty = totals.days.find(row => row.label === idle);
  assert.equal(empty.tokens.codex, 0);
  assert.equal(empty.usd.codex, 0);
  assert.equal(empty.usd.agy, null);
  assert.equal(totals.project.partial.tokens.claude, undefined);
  const covered = tokenTotals(series.log.slice(1, 4), cost.log.slice(1, 4));
  for (const [metric, chart] of [["tokens", series.log], ["usd", cost.log]]) {
    assert.equal(covered.project.partial[metric].codex, undefined);
    const expected = chart.reduce((sum, day) => sum + Object.values(day[metric]).reduce((a, b) => a + b, 0), 0);
    for (const rows of [totals.days, totals.periods.all.weeks, [totals.project]]) {
      assert.equal(rows.reduce((sum, row) => sum + row[metric].total, 0), expected);
    }
  }
});

test("chart placeholders, gaps and missing prices stay unknown while measured subtotals survive", () => {
  const history = {
    report: () => ({ first_day: "2026-12-31" }),
    dailyRows: () => [{ day: "2026-12-31", agent: "claude", counted: 20, missing: 0, client_prompts: 1 }],
  };
  const series = historyDailySeries(history, null, new Date("2026-12-31T23:10:00Z"));
  const cost = buildCost({ days: series.days, table, sourceRows: [],
    logRows: [{ day: "2026-12-31", agent: "claude", model: "empty", input: 20 }] });
  const { days, project } = tokenTotals(series.log, cost.log);
  assert.equal(days[0].label, "2027-01-01");
  assert.equal(days[0].tokens.total, null);
  assert.equal(days[0].usd.total, null);
  assert.equal(days[1].tokens.codex, null);
  assert.equal(days[1].usd.claude, null);
  assert.equal(project.unknown, 15);
  assert.equal(project.tokens.total, 20);
  assert.equal(project.partial.tokens.total, true);
  assert.equal(project.usd.total, null);
});
