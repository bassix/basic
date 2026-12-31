import { test } from "node:test";
import assert from "node:assert/strict";
import { createGiteaAdapter, FETCH_LIMITS } from "../adapters/gitea.mjs";
import { GiteaDays } from "../adapters/gitea-days.mjs";
import { historyDailySeries } from "../log-history-series.mjs";
import { buildMetrics } from "../metrics/index.mjs";
import { dailySeries, giteaSeries } from "../metrics/series.mjs";
import { formatTime } from "../../frontend/scripts/lib/format.js";
import { renderCharts } from "../../frontend/scripts/views/dashboard.js";

const now = new Date("2026-12-20T14:00:00Z");
const projectStart = "2026-12-01";
const archive = { report: () => ({ complete: true }), dailyRows: () => [] };
const series = data => historyDailySeries(archive, data, now, null, false, { projectStart });

function fixture(t) {
  t.mock.timers.enable({ apis: ["Date"], now });
  const merge = (number, date) => ({ number, updated_at: date, merged_at: date, state: "closed",
    merged: true, merge_commit_sha: "merge-" + number, body: "private pull text" });
  const pulls = [
    merge(4, "2026-12-19T13:00Z"),
    { ...merge(3, "2026-12-18T13:00Z"), merged: false },
    { ...merge(2, "2026-12-04T13:00Z"), merge_commit_sha: "" },
    merge(1, "2026-12-01T23:15Z"),
  ];
  const runs = [19, 3, 2].map(id => ({ id, status: "success",
    created_at: "2026-12-" + String(id).padStart(2, "0") + "T12:00Z" }));
  const issues = [{ number: 5, state: "closed", created_at: "2026-12-01T11:00Z", closed_at: "2026-12-03T11:00Z" }];
  const failures = new Set();
  const fetchImpl = async url => {
    const target = new URL(url);
    const name = target.pathname.split("/").at(-1);
    const page = Number(target.searchParams.get("page") ?? 1);
    if (failures.has(name + page)) return new Response("", { status: 503 });
    const rows = { pulls, issues, runs }[name] ?? [];
    const items = rows.slice((page - 1) * 2, page * 2);
    return Response.json(name === "runs" ? { workflow_runs: items } : items, { headers: { "x-total-count": String(rows.length) } });
  };
  // Disable extra backlog requests so cycle one stops after first pages and exposes the incomplete-history gap.
  const limits = { ...FETCH_LIMITS, page: 2, requests: 9, backlogRequests: 0 };
  const adapter = createGiteaAdapter({ gitea: { url: "https://git.example.test", owner: "team", repo: "site" }, fetchImpl, limits });
  return { adapter, limits, failures, pulls };
}

test("paged Berlin days distinguish incomplete history, old merges and measured zeros (#2498)", async t => {
  const { adapter, limits, pulls } = fixture(t);
  const first = await adapter.run();
  const partial = series(first.data);
  assert.deepEqual(partial.gitea_days, partial.days);
  assert.equal(partial.gitea.length, 20);
  assert.equal(partial.gitea[1].merged, null);
  assert.match(partial.gitea[1].gaps.pulls, /pagination/);
  assert.equal(partial.gitea[17].merged, null, "last page may split a day");
  assert.equal(partial.gitea[18].merged, 1);
  assert.equal(partial.gitea[19].merged, 0);
  assert.equal(partial.gitea[1].runs, null);
  assert.equal(partial.gitea[0].opened, 1);
  assert.equal(partial.gitea[2].closed, 1);

  limits.requests = 16;
  const second = await adapter.run({ previous: first.data });
  const full = series(second.data);
  assert.equal(full.gitea[0].merged, 0);
  assert.equal(full.gitea[1].merged, 1, "23:15 UTC is the following Berlin day");
  assert.equal(full.gitea.reduce((n, d) => n + d.merged, 0), 2, "both flag and SHA are required");
  assert.equal(full.gitea[1].runs.success, 1, "Actions chart continues past the detail window");
  assert.equal(second.data.runs.length, 1);
  assert.doesNotMatch(JSON.stringify(second.data), /private pull text/);
  const fallback = dailySeries([], second.data, now, 14, { projectStart });
  assert.equal(fallback.log.length, 14);
  assert.deepEqual(fallback.gitea, full.gitea);
  const metrics = buildMetrics({ git: { first_committed_at: projectStart + "T10:00Z" }, gitea: second.data }, [], now);
  assert.deepEqual(metrics["K-08"].value.gitea, full.gitea);

  const tomorrow = dailySeries([], second.data, new Date("2026-12-20T23:05Z"), 14, { projectStart }).gitea.at(-1);
  assert.equal(tomorrow.merged, null);
  assert.match(tomorrow.gaps.pulls, /last Gitea refresh/);

  pulls[0].merged = false;
  const refreshed = await adapter.run({ previous: second.data });
  assert.equal(series(refreshed.data).gitea[18].merged, 0, "page one refreshes every cycle");
});

test("a failed continuation reports a gap and retries without losing other day series", async t => {
  const { adapter, limits, failures } = fixture(t);
  limits.requests = 16;
  failures.add("pulls2");
  const failed = await adapter.run();
  const day = series(failed.data).gitea[1];
  assert.equal(day.merged, null);
  assert.match(day.gaps.pulls, /unavailable/);
  assert.equal(day.opened, 0);
  assert.equal(series(failed.data).gitea[18].merged, 1, "complete newer days remain available");
  failures.clear();
  const recovered = await adapter.run({ previous: failed.data });
  assert.equal(series(recovered.data).gitea[1].merged, 1);
});

const runItem = (id, day, conclusion = "success") => ({
  id, status: "completed", conclusion, started_at: `${day}T12:00:00Z`, completed_at: `${day}T12:01:00Z`,
});
const pullItem = (number, mergedDay, updatedDay = mergedDay) => ({
  number, state: "closed", merged: true, merge_commit_sha: `sha-${number}`,
  merged_at: `${mergedDay}T12:00:00Z`, updated_at: `${updatedDay}T12:00:00Z`,
});
const issueItem = (number, createdDay, closedDay = null) => ({
  number, state: closedDay ? "closed" : "open",
  created_at: `${createdDay}T12:00:00Z`, updated_at: `${closedDay ?? createdDay}T12:00:00Z`,
  closed_at: closedDay ? `${closedDay}T12:00:00Z` : null,
});
const seriesFor = (key, snap, range) => giteaSeries({ pulls: [], issues: [], runs: [], day_history: { [key]: snap } }, range);

test("complete history then restart keeps all days, same sums and counts today up across all three keys (#2758)", t => {
  const t1 = Date.parse("2026-12-20T12:00:00.000Z");
  const t2 = Date.parse("2026-12-20T12:05:00.000Z");
  const t1Iso = new Date(t1).toISOString();
  const range = ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
  t.mock.timers.enable({ apis: ["Date"], now: t1 });

  // Runs: complete walk before restart, then restart with page 1 only and one new run today.
  const runsBefore = new GiteaDays("runs");
  runsBefore.observe(1, [runItem(7, "2026-12-20"), runItem(6, "2026-12-19"), runItem(5, "2026-12-19")], { more: true, total: 7 });
  runsBefore.observe(2, [runItem(4, "2026-12-18"), runItem(3, "2026-12-18"), runItem(2, "2026-12-18"), runItem(1, "2026-12-17")], { more: false, total: 7 });
  const savedRuns = runsBefore.snapshot();
  assert.equal(savedRuns.reason, null);

  t.mock.timers.setTime(t2);
  const runsAfter = new GiteaDays("runs");
  // Page 1 has the new run #8 today plus only one of the two runs on the split boundary day 12-19.
  runsAfter.observe(1, [runItem(8, "2026-12-20"), runItem(7, "2026-12-20"), runItem(6, "2026-12-19")], { more: true, total: 8 });
  const runsSnap = runsAfter.snapshot(null, null, savedRuns);
  assert.equal(runsSnap.reason, null);
  assert.equal(runsSnap.after, null);
  assert.equal(runsSnap.carried_at, t1Iso);
  assert.equal(runsSnap.carried_through, "2026-12-19");
  const runRows = seriesFor("runs", runsSnap, range);
  assert.ok(runRows.every(row => !row.gaps && row.runs !== null));
  assert.deepEqual(runRows.map(row => row.runs.success), [1, 3, 2, 2], "old days keep saved sums, today counts up");
  assert.equal(runRows[2].carried.runs, t1Iso);
  assert.equal(runRows[3].carried, undefined);

  // Pulls: complete walk before restart, then restart with a new merge today and an old merged PR commented on today.
  t.mock.timers.setTime(t1);
  const pullsBefore = new GiteaDays("pulls");
  pullsBefore.observe(1, [pullItem(6, "2026-12-20"), pullItem(5, "2026-12-19"), pullItem(4, "2026-12-19")], { more: true, total: 6 });
  pullsBefore.observe(2, [pullItem(3, "2026-12-18"), pullItem(2, "2026-12-17"), pullItem(1, "2026-12-17")], { more: false, total: 6 });
  const savedPulls = pullsBefore.snapshot();

  t.mock.timers.setTime(t2);
  const pullsAfter = new GiteaDays("pulls");
  // Pull #2 (merged on 12-17) was commented on today so it appears on page 1; boundary is 12-19 (split).
  pullsAfter.observe(1, [pullItem(7, "2026-12-20"), pullItem(6, "2026-12-20"), pullItem(2, "2026-12-17", "2026-12-20"), pullItem(5, "2026-12-19")], { more: true, total: 7 });
  const pullsSnap = pullsAfter.snapshot(null, null, savedPulls);
  assert.equal(pullsSnap.reason, null);
  assert.equal(pullsSnap.after, null);
  const pullRows = seriesFor("pulls", pullsSnap, range);
  assert.ok(pullRows.every(row => !row.gaps));
  assert.deepEqual(pullRows.map(row => row.merged), [2, 1, 2, 2], "old merge day is not reduced or double-counted, today counts up");

  // Issues: keep saved counts until the walk completes so old issues closed today are never miscounted.
  t.mock.timers.setTime(t1);
  const issuesBefore = new GiteaDays("issues");
  issuesBefore.observe(1, [issueItem(4, "2026-12-20", "2026-12-20"), issueItem(3, "2026-12-19", "2026-12-19")], { more: true, total: 4 });
  issuesBefore.observe(2, [issueItem(2, "2026-12-18", null), issueItem(1, "2026-12-17", "2026-12-20")], { more: false, total: 4 });
  const savedIssues = issuesBefore.snapshot();

  t.mock.timers.setTime(t2);
  const issuesAfter = new GiteaDays("issues");
  issuesAfter.observe(1, [issueItem(5, "2026-12-20", null), issueItem(4, "2026-12-20", "2026-12-20")], { more: true, total: 5 });
  const issuesPartial = issuesAfter.snapshot(null, null, savedIssues);
  assert.equal(issuesPartial.reason, null);
  assert.equal(issuesPartial.after, null);
  assert.equal(issuesPartial.carried_at, t1Iso);
  const issueRows = seriesFor("issues", issuesPartial, range);
  assert.ok(issueRows.every(row => !row.gaps));
  assert.deepEqual(issueRows.map(row => [row.opened, row.closed]), [[1, 0], [1, 0], [1, 1], [1, 2]]);

  // Once the walk completes (including old issue #2 now closed today), all fresh totals replace the saved ones.
  issuesAfter.observe(2, [issueItem(3, "2026-12-19", "2026-12-19"), issueItem(2, "2026-12-18", "2026-12-20"), issueItem(1, "2026-12-17", "2026-12-20")], { more: false, total: 5 });
  const issuesFull = issuesAfter.snapshot(null, null, savedIssues);
  assert.equal(issuesFull.reason, null);
  assert.equal(issuesFull.carried_at, undefined);
  assert.deepEqual(seriesFor("issues", issuesFull, range).map(row => [row.opened, row.closed]), [[1, 0], [1, 0], [1, 1], [2, 3]]);
});

test("a changed old day takes its new value (also when smaller or zero) once the walk passes the split boundary day (#2758)", t => {
  const t1 = Date.parse("2026-12-20T12:00:00.000Z");
  const range = ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
  t.mock.timers.enable({ apis: ["Date"], now: t1 });

  const before = new GiteaDays("runs");
  before.observe(1, [
    runItem(7, "2026-12-20"), runItem(6, "2026-12-19"), runItem(5, "2026-12-19"),
    runItem(4, "2026-12-18"), runItem(3, "2026-12-18"), runItem(2, "2026-12-18"),
    runItem(1, "2026-12-17"),
  ], { more: false, total: 7 });
  const saved = before.snapshot();

  // Page 1 only has items on today (2026-12-20): today itself is the split boundary and keeps the saved count.
  const todaySplit = new GiteaDays("runs");
  todaySplit.observe(1, [runItem(9, "2026-12-20"), runItem(8, "2026-12-20")], { more: true, total: 9 });
  assert.deepEqual(seriesFor("runs", todaySplit.snapshot(null, null, saved), range).map(r => r.runs.success), [1, 3, 2, 1]);

  // Restart: 12-19 dropped from 2 to 0, and 12-18 dropped from 3 to 1.
  const walk = new GiteaDays("runs");
  walk.observe(1, [runItem(7, "2026-12-20"), runItem(4, "2026-12-18")], { more: true, total: 3 });
  const step1 = walk.snapshot(null, null, saved);
  // 12-19 is passed -> replaced by 0; 12-18 is the split boundary day -> still keeps saved 3.
  assert.deepEqual(seriesFor("runs", step1, range).map(r => r.runs.success), [1, 3, 0, 1]);

  // Page 2 advances the boundary to 12-17, passing 12-18 completely -> 12-18 updates to the smaller count 1.
  walk.observe(2, [runItem(1, "2026-12-17")], { more: true, total: 3 });
  const step2 = walk.snapshot(null, null, step1);
  assert.deepEqual(seriesFor("runs", step2, range).map(r => r.runs.success), [1, 1, 0, 1]);
});

test("days that were never known stay null, never zero, including across midnight or downtime (#2758)", t => {
  const t1 = Date.parse("2026-12-18T12:00:00.000Z");
  const t2 = Date.parse("2026-12-20T12:00:00.000Z");
  const range = ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
  t.mock.timers.enable({ apis: ["Date"], now: t1 });

  // Case 1: incomplete saved history (only 12-18 known, <= 12-17 never known).
  const partialBefore = new GiteaDays("runs");
  partialBefore.observe(1, [runItem(4, "2026-12-18"), runItem(3, "2026-12-17")], { more: true, total: 10 });
  const partialSaved = partialBefore.snapshot();
  assert.equal(partialSaved.after, "2026-12-17");

  t.mock.timers.setTime(t2);
  const afterPartial = new GiteaDays("runs");
  afterPartial.observe(1, [runItem(6, "2026-12-20"), runItem(5, "2026-12-19")], { more: true, total: 12 });
  const snapPartial = afterPartial.snapshot(null, null, partialSaved);
  const partialRows = seriesFor("runs", snapPartial, range);
  assert.deepEqual(partialRows.map(r => r.runs?.success ?? null), [null, null, 1, null, 1]);
  assert.match(partialRows[1].gaps.runs, /pagination incomplete/);
  assert.match(partialRows[3].gaps.runs, /pagination incomplete/);

  // Case 2: complete through 12-18, restart on 12-20 reaching 12-19 leaves 12-19 null until passed.
  t.mock.timers.setTime(t1);
  const fullBefore = new GiteaDays("pulls");
  fullBefore.observe(1, [pullItem(2, "2026-12-18"), pullItem(1, "2026-12-16")], { more: false, total: 2 });
  const fullSaved = fullBefore.snapshot();

  t.mock.timers.setTime(t2);
  const afterGap = new GiteaDays("pulls");
  afterGap.observe(1, [pullItem(4, "2026-12-20"), pullItem(3, "2026-12-19")], { more: true, total: 4 });
  const gapSnap = afterGap.snapshot(null, null, fullSaved);
  assert.deepEqual(seriesFor("pulls", gapSnap, range).map(r => r.merged), [1, 0, 1, null, 1]);
  // Passing 12-19 (boundary reaches 12-18) closes the hole completely.
  afterGap.observe(2, [pullItem(2, "2026-12-18")], { more: true, total: 4 });
  const closedSnap = afterGap.snapshot(null, null, gapSnap);
  assert.equal(closedSnap.reason, null);
  assert.equal(closedSnap.after, null);
  assert.deepEqual(seriesFor("pulls", closedSnap, range).map(r => r.merged), [1, 0, 1, 1, 1]);

  // Case 3: issues complete through 12-18, restart on 12-20 leaves 12-19 and 12-20 null until complete.
  t.mock.timers.setTime(t1);
  const issuesBefore = new GiteaDays("issues");
  issuesBefore.observe(1, [issueItem(1, "2026-12-17", "2026-12-18")], { more: false, total: 1 });
  const issuesSaved = issuesBefore.snapshot();

  t.mock.timers.setTime(t2);
  const issuesRestart = new GiteaDays("issues");
  issuesRestart.observe(1, [issueItem(2, "2026-12-20", null)], { more: true, total: 2 });
  const issuesGap = issuesRestart.snapshot(null, null, issuesSaved);
  assert.deepEqual(seriesFor("issues", issuesGap, range).map(r => r.opened), [0, 1, 0, null, null]);
  assert.deepEqual(seriesFor("issues", issuesGap, range).map(r => r.closed), [0, 0, 1, null, null]);
});

test("two restarts during an unfinished walk lose neither counts nor boundary (#2758)", t => {
  const t1 = Date.parse("2026-12-20T12:00:00.000Z");
  const t2 = Date.parse("2026-12-20T12:05:00.000Z");
  const t3 = Date.parse("2026-12-20T12:10:00.000Z");
  const t1Iso = new Date(t1).toISOString();
  const range = ["2026-12-16", "2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
  t.mock.timers.enable({ apis: ["Date"], now: t1 });

  // Incomplete walk 1 reaches boundary 12-17 (knows 12-18..12-20, <= 12-17 unknown).
  const walk1 = new GiteaDays("runs");
  walk1.observe(1, [runItem(5, "2026-12-20"), runItem(4, "2026-12-19"), runItem(3, "2026-12-18"), runItem(2, "2026-12-17")], { more: true, total: 8 });
  const snap1 = walk1.snapshot();
  assert.equal(snap1.after, "2026-12-17");

  // Restart #1: walk 2 only reaches boundary 12-18 with a new run on 12-19.
  t.mock.timers.setTime(t2);
  const walk2 = new GiteaDays("runs");
  walk2.observe(1, [runItem(6, "2026-12-20"), runItem(5, "2026-12-20"), runItem(40, "2026-12-19"), runItem(4, "2026-12-19"), runItem(3, "2026-12-18")], { more: true, total: 10 });
  const snap2 = walk2.snapshot(null, null, snap1);
  assert.equal(snap2.after, "2026-12-17");
  assert.equal(snap2.carried_at, t1Iso);

  // Restart #2: walk 3 only reaches boundary 12-19 with another new run today.
  t.mock.timers.setTime(t3);
  const walk3 = new GiteaDays("runs");
  walk3.observe(1, [runItem(7, "2026-12-20"), runItem(6, "2026-12-20"), runItem(5, "2026-12-20"), runItem(40, "2026-12-19")], { more: true, total: 11 });
  const snap3 = walk3.snapshot(null, null, snap2);
  assert.equal(snap3.after, "2026-12-17", "the merged boundary survives two restarts");
  assert.equal(snap3.carried_at, t1Iso, "the oldest carried walk time is preserved");
  assert.deepEqual(seriesFor("runs", snap3, range).map(r => r.runs?.success ?? null), [null, null, 1, 2, 3]);
});

test("damaged saved history is ignored as a whole for runs, pulls and issues (#2758)", t => {
  const t1 = Date.parse("2026-12-20T12:00:00.000Z");
  t.mock.timers.enable({ apis: ["Date"], now: t1 });
  const range = ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
  const base = (counts, extra = {}) => ({ counts, reason: null, through: "2026-12-20", after: null, ...extra });

  const damagedRuns = [
    "not an object",
    [],
    base(null),
    base([]),
    base({ "2026-12-18": { success: 4 }, "2026-12-17": { success: -1 } }),
    base({ "2026-12-18": { success: 1.5 } }),
    base({ "2026-12-18": { success: "2" } }),
    base({ "2026-12-18": { merged: 1 } }),
    base({ "2026-12-18": { unknown: 1 } }),
    base({ "2026-02-30": { success: 1 } }),
    base({ "2026-12-18": { success: 4 } }, { extra_key: true }),
    base({ "2026-12-18": { success: 4 } }, { reason: 42 }),
    base({ "2026-12-18": { success: 4 } }, { through: 20261220 }),
    base({ "2026-12-18": { success: 4 } }, { at: "not-a-timestamp" }),
    base({ "2026-12-18": { success: 4 } }, { after: "2026-12-17" }),
  ];
  for (const bad of damagedRuns) {
    const days = new GiteaDays("runs");
    days.observe(1, [runItem(2, "2026-12-20"), runItem(1, "2026-12-19")], { more: true, total: 5 });
    const snap = days.snapshot(null, null, bad);
    assert.equal(snap.reason, "Gitea pagination incomplete");
    assert.equal(snap.after, "2026-12-19");
    assert.deepEqual(seriesFor("runs", snap, range).map(r => r.runs?.success ?? null), [null, null, null, 1]);
  }

  for (const [key, item, badCounts] of [
    ["pulls", pullItem(1, "2026-12-19"), { "2026-12-18": { merged: 2 }, "2026-12-17": { bogus: 1 } }],
    ["issues", issueItem(1, "2026-12-19"), { "2026-12-18": { opened: 2 }, "2026-12-17": { closed: -1 } }],
  ]) {
    const days = new GiteaDays(key);
    days.observe(1, [item], { more: true, total: 5 });
    const snap = days.snapshot(null, null, base(badCounts));
    assert.equal(snap.reason, "Gitea pagination incomplete", key);
    assert.equal(seriesFor(key, snap, range)[1][key === "pulls" ? "merged" : "opened"], null, key);
  }
});

test("dashboard chart shows one short note with the earlier walk time and omits it when unknown or complete (#2758)", t => {
  const t1 = Date.parse("2026-12-20T12:00:00.000Z");
  const t2 = Date.parse("2026-12-20T12:05:00.000Z");
  const t1Iso = new Date(t1).toISOString();
  const t2Iso = new Date(t2).toISOString();
  const range = ["2026-12-17", "2026-12-18", "2026-12-19", "2026-12-20"];
  t.mock.timers.enable({ apis: ["Date"], now: t1 });

  function node(tag) {
    const n = { tag, children: [], attributes: {}, className: "", textContent: "", hidden: false, open: false, listeners: {}, style: { setProperty() {} }, classList: { toggle() {} } };
    n.setAttribute = (k, v) => (n.attributes[k] = String(v));
    n.append = (...c) => n.children.push(...c);
    n.replaceChildren = (...c) => (n.children = c);
    n.addEventListener = (type, fn) => (n.listeners[type] = fn);
    n.querySelector = () => null;
    return n;
  }
  const all = (n, fn, out = []) => (fn(n) && out.push(n), (n.children ?? []).forEach(c => typeof c === "object" && all(c, fn, out)), out);
  const elements = new Map(["db-ci-chart", "db-ci-source"].map(id => [id, node(id.endsWith("-chart") ? "figure" : "p")]));
  const previousDocument = globalThis.document;
  t.after(() => { if (previousDocument) globalThis.document = previousDocument; else delete globalThis.document; });
  globalThis.document = {
    createElement: node, createElementNS: (_, tag) => node(tag),
    createTextNode: text => ({ textContent: text }), getElementById: id => elements.get(id) ?? null,
  };

  const before = new GiteaDays("runs");
  before.observe(1, [runItem(4, "2026-12-20"), runItem(3, "2026-12-19"), runItem(2, "2026-12-18"), runItem(1, "2026-12-17")], { more: false, total: 4 });
  const saved = before.snapshot();

  t.mock.timers.setTime(t2);
  const restarted = new GiteaDays("runs");
  restarted.observe(1, [runItem(5, "2026-12-20"), runItem(4, "2026-12-20"), runItem(3, "2026-12-19")], { more: true, total: 5 });
  const merged = restarted.snapshot(null, null, saved);
  const render = snap => renderCharts(
    { freshness: { sources: [{ id: "gitea", last_success_at: t2Iso }] } },
    { days: range, gitea_days: range, gitea: seriesFor("runs", snap, range) },
  );

  render(merged);
  const withTime = elements.get("db-ci-source").textContent;
  assert.match(withTime, new RegExp(`3 of 4 days as of ${formatTime(t1Iso).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`));
  assert.doesNotMatch(withTime, /pagination incomplete|without data/);
  const rows = all(elements.get("db-ci-chart"), n => n.tag === "tr");
  assert.equal(rows[1].children.at(-1).textContent, `as of ${formatTime(t1Iso)}`);
  assert.equal(rows[4].children.at(-1).textContent, "–");

  // Unknown time in saved history: no extra note on the chart.
  const withoutAt = { ...saved };
  delete withoutAt.at;
  render(restarted.snapshot(null, null, withoutAt));
  const noTime = elements.get("db-ci-source").textContent;
  assert.equal(noTime, `Gitea Actions · completed runs by result · as of ${formatTime(t2Iso)}`);
  assert.doesNotMatch(noTime, /time unknown|days as of/);

  // Walk completes: note disappears.
  restarted.observe(2, [runItem(2, "2026-12-18"), runItem(1, "2026-12-17")], { more: false, total: 5 });
  render(restarted.snapshot(null, null, saved));
  assert.equal(elements.get("db-ci-source").textContent, `Gitea Actions · completed runs by result · as of ${formatTime(t2Iso)}`);
});
