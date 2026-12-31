// Detailed runs stop at the rolling window (#1207). Dashboard counts keep paging (#2498).
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createGiteaAdapter, FETCH_LIMITS, RUNS_WINDOW_DAYS } from "../adapters/gitea.mjs";
import { dayRange, giteaSeries } from "../metrics/series.mjs";

const gitea = { url: "https://git.example.test", owner: "bassix", repo: "basic", unavailableReason: null };
Object.defineProperty(gitea, "token", { value: "mcr-read-token-canary-5f1e", enumerable: false });

const TOTAL = 6000;
const STEP_MS = 5 * 60 * 1000;
const NOW = Date.now();
// Newest first, one run every five minutes: about 288 a day, so 6000 runs reach back about 21 days.
const runs = Array.from({ length: TOTAL }, (_, i) => {
  const at = new Date(NOW - i * STEP_MS).toISOString();
  // Every 40th run was cancelled before it started: Gitea reports the Unix epoch as its start (#1287).
  return { id: TOTAL - i, display_title: `run ${TOTAL - i}`, path: "ci.yml@refs/heads/develop", event: "push", status: "success", conclusion: "success", head_sha: "a".repeat(40), head_branch: "develop", started_at: i % 40 === 7 ? "1970-01-01T01:00:00+01:00" : at, created_at: at, completed_at: at, repository: { description: "x".repeat(4000) } };
});

function fake() {
  const pages = [];
  const impl = async (url) => {
    const u = new URL(url);
    const path = u.pathname.replace("/api/v1/repos/bassix/basic", "").replace("/api/v1", "");
    if (path === "/actions/runs") {
      const page = Number(u.searchParams.get("page") ?? 1);
      pages.push(page);
      return Response.json({ workflow_runs: runs.slice((page - 1) * 50, page * 50), total_count: TOTAL });
    }
    if (path === "/issues" || path === "/pulls") return Response.json([]);
    if (path === "/version") return Response.json({ version: "1.24.0" });
    if (path.startsWith("/branches/")) return Response.json({ name: "main", commit: { id: "m".repeat(40), timestamp: new Date(NOW).toISOString() } });
    return Response.json([]);
  };
  return { impl, pages };
}

async function sweep() {
  const f = fake();
  const adapter = createGiteaAdapter({ gitea, fetchImpl: f.impl });
  let result;
  for (let cycle = 0; cycle < 120; cycle += 1) {
    result = await adapter.run({});
    if (!result.data.truncated.includes("runs")) break;
  }
  return { f, result };
}

describe("Runs history window (#1207)", () => {
  test("paging stops at the first page older than the window", async () => {
    const { f, result } = await sweep();
    const perWindow = Math.ceil(RUNS_WINDOW_DAYS * 86400000 / STEP_MS);
    const lastNeeded = Math.ceil(perWindow / 50) + 1;
    assert.ok(Math.max(...f.pages) <= lastNeeded && Math.max(...f.pages) >= lastNeeded - 1, `last page ${Math.max(...f.pages)}`);
    assert.ok(Math.max(...f.pages) < TOTAL / 50);
    assert.ok(!result.data.truncated.includes("runs"));
    assert.ok(result.data.runs.every((r) => Date.parse(r.started_at) >= NOW - RUNS_WINDOW_DAYS * 86400000));
  });

  test("runs with an epoch start time neither end the sweep nor drop out of the window (#1287)", async () => {
    const { result } = await sweep();
    const perWindow = Math.floor(RUNS_WINDOW_DAYS * 86400000 / STEP_MS);
    assert.ok(result.data.runs.length >= perWindow - 1, `${result.data.runs.length} runs of about ${perWindow}`);
    assert.ok(result.data.runs.every((r) => Date.parse(r.started_at) > Date.parse("2000-01-01")));
    const days = dayRange(new Date(NOW));
    const series = giteaSeries({ pulls: [], issues: [], runs: result.data.runs }, days);
    assert.ok(series.every((d) => d.runs.success > 0), "every day of the chart window has runs");
    const inDays = runs.filter((r) => days.includes(dayRange(new Date(r.completed_at)).at(-1))).length;
    assert.equal(series.reduce((n, d) => n + d.runs.success, 0), inDays, "runs per day add up to the runs of the window");
  });

  test("cold start spends the free request budget on the runs window and reports its coverage (#1294)", async () => {
    const f = fake();
    const adapter = createGiteaAdapter({ gitea, fetchImpl: f.impl });
    const first = await adapter.run({});
    assert.ok(first.data.runs_coverage.covered_days < RUNS_WINDOW_DAYS, "the first cycle does not cover the window yet");
    assert.ok(first.data.requests <= FETCH_LIMITS.requests + FETCH_LIMITS.backlogRequests, "the budget is respected");
    assert.ok(Math.max(...f.pages) >= 5, "more than the two slots of a settled cycle went to runs pages");
    let cycles = 1, result = first;
    while (result.data.truncated.includes("runs") && cycles < 40) { result = await adapter.run({}); cycles += 1; }
    assert.ok(cycles <= 20, `${cycles} cycles to cover the window`);
    assert.equal(result.data.runs_coverage.covered_days, RUNS_WINDOW_DAYS);
  });

  test("a restart with the persisted history shows the full chart on the first cycle (#1294)", async () => {
    const { result } = await sweep();
    const restarted = createGiteaAdapter({ gitea, fetchImpl: fake().impl });
    const first = await restarted.run({ previous: result.data });
    const days = giteaSeries(first.data, dayRange(new Date(NOW)));
    assert.ok(days.every((d) => d.runs && d.runs.success > 0), "every chart day has runs right after the restart");
  });

  test("more than 5,000 runs stay under the history byte limit without a runs note", async () => {
    const { result } = await sweep();
    assert.equal(TOTAL > 5000, true);
    assert.ok(Buffer.byteLength(JSON.stringify(result.data.runs)) < FETCH_LIMITS.historyBytes / 4);
    assert.ok(!result.notes.some((n) => n.startsWith("runs:") || n.includes("byte limit")));
    assert.equal(result.data.parts_failed.runs, undefined);
  });

  test("today's figures are complete once the window is collected", async () => {
    const { result } = await sweep();
    const days = dayRange(new Date(NOW));
    const today = giteaSeries({ pulls: [], issues: [], runs: result.data.runs }, days).at(-1);
    const expected = runs.filter((r) => dayRange(new Date(r.completed_at)).at(-1) === days.at(-1)).length;
    assert.equal(today.runs.success, expected);
    assert.ok(expected > 0);
  });

  test("day counts continue past 100 pages and 5,000 runs within the cycle budget", async () => {
    const f = fake();
    const adapter = createGiteaAdapter({ gitea, fetchImpl: f.impl });
    let result;
    for (let cycle = 0; cycle < 70; cycle++) {
      result = await adapter.run();
      assert.ok(result.data.requests <= FETCH_LIMITS.requests + FETCH_LIMITS.backlogRequests);
      if (!result.data.day_history.runs.reason) break;
    }
    assert.equal(result.data.day_history.runs.reason, null);
    assert.ok(result.data.runs.length < 5000);
    const all = giteaSeries(result.data, dayRange(new Date(NOW), 22));
    assert.equal(all.reduce((sum, day) => sum + day.runs.success, 0), TOTAL);
  });

  test("a window too large for the 5,000 record cap stays marked incomplete with a clear note", async () => {
    const f = fake();
    const adapter = createGiteaAdapter({ gitea, fetchImpl: f.impl, limits: { ...FETCH_LIMITS, runsWindowDays: 30 } });
    let result;
    for (let cycle = 0; cycle < 120; cycle += 1) result = await adapter.run({});
    assert.ok(result.data.truncated.includes("runs"));
    assert.ok(result.notes.some((n) => n.includes("runs:") && n.includes("window of 30 days not fully covered")));
  });
});
