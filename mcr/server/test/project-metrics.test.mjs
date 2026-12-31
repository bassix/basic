// Tests for the project metrics (plan/50-control-room/53-metrics.md, adapted to sprints): progress, current sprint,
// lead times, budget, decisions, approvals, blockers, acceptance state.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { abortedReviews, acceptanceState, blockers, deltas, ciRate, currentSprint, decisionState, durations, pullOfIssue, pullView, releaseApprovals, sprintProgress } from "../metrics/project.mjs";
import { guideline } from "../metrics/guideline.mjs";
import { buildMetrics, giteaView } from "../metrics/index.mjs";
import { existsSync, mkdtempSync, mkdirSync, readFileSync, readdirSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";
import { Collector } from "../collector.mjs";
import { createGiteaAdapter, dueDetails, FETCH_LIMITS } from "../adapters/gitea.mjs";
import { createPlanAdapter, parsePlanReadme } from "../adapters/plan.mjs";
import { normalizeComment, normalizeRun, reportedCheck } from "../metrics/gitea.mjs";
import { planningRecords } from "../../frontend/scripts/lib/planning-records.js";
import { pullRow } from "../../frontend/scripts/views/pulls.js";
import { createDashboard } from "../../frontend/scripts/views/dashboard.js";
import { formatTime } from "../../frontend/scripts/lib/format.js";
import { entrySummary } from "../entry-summary.mjs";


const plan = { sprints: [{ number: 1, goal: "Website visible", documents: ["10-foundation/11-backend-init.md"] }, { number: 2, goal: "Home page", documents: [] }] };
const ms = (id, title, state = "open") => ({ id, title, state, open_issues: null, closed_issues: null, due_on: null, closed_at: null });
const iss = (number, extra = {}) => ({ number, title: `I${number}`, state: "open", kind: "feature", labels: [], milestone: { id: 1, title: "sprint-01" }, checklist: null, comments: undefined, comment_count: 0, created_at: "2026-10-25T08:00:00Z", closed_at: null, ...extra });
const pr = (number, extra = {}) => pullView({ number, title: `P${number}`, state: "open", author: "dev", head_sha: "H", closes: [], refs: [], reviews: [], status: null, checklist: null, created_at: "2026-10-25T08:00:00Z", merged_at: null, ...extra });

describe("Sprint progress (K-05, AK-53-01)", () => {
  test("one of two issues closed yields 1 of 2 and 50 %, never 100 %; an empty milestone has no percentage", () => {
    const gitea = { issues: [iss(1, { state: "closed" }), iss(2)], pulls: [pr(9, { state: "merged", closes: [1] })], milestones: [ms(1, "sprint-01"), ms(2, "sprint-02")] };
    const [one, two] = sprintProgress(plan, gitea, true);
    assert.deepEqual([one.closed, one.open, one.percent, one.closed_with_merged_pr, one.goal], [1, 1, 50, 1, "Website visible"]);
    assert.deepEqual([two.percent, two.percent_reason], [null, "Milestone has no issues yet"]);
  });

  test("partial Gitea data or a missing milestone give counters only, with the reason", () => {
    const gitea = { issues: [iss(1, { state: "closed" })], pulls: [], milestones: [ms(1, "sprint-01")] };
    const [one, two] = sprintProgress(plan, gitea, false);
    assert.deepEqual([one.percent, one.percent_reason], [null, "Gitea data incomplete (partial)"]);
    assert.match(two.percent_reason, /No milestone sprint-02/);
    assert.equal(sprintProgress(plan, null, false)[0].percent_reason, "Gitea unavailable");
  });

  test("release milestones vX.Y.Z are not sprints; the current sprint is the lowest open one with open issues", () => {
    const gitea = { issues: [iss(1, { state: "closed" }), iss(2, { milestone: { id: 2, title: "sprint-02" } })], pulls: [], milestones: [ms(1, "sprint-01"), ms(2, "sprint-02"), ms(3, "v0.1.0")] };
    const sprints = sprintProgress(plan, gitea, true);
    assert.deepEqual(sprints.map((s) => s.number), [1, 2]);
    assert.equal(currentSprint(sprints).value, 2);
    assert.equal(currentSprint([]).value, null);
  });
});

describe("Lead times (K-70, K-71, AK-53-04)", () => {
  const items = (n) => Array.from({ length: n }, (_, i) => ({ number: i + 1, created_at: "2026-10-25T00:00:00Z", closed_at: `2026-10-25T0${i + 1}:00:00Z` }));
  test("fewer than five: single values with the count; from five: the median", () => {
    const four = durations(items(4), "created_at", "closed_at");
    assert.deepEqual([four.count, four.median_hours, four.values.map((v) => v.hours)], [4, null, [1, 2, 3, 4]]);
    const five = durations(items(5), "created_at", "closed_at");
    assert.deepEqual([five.count, five.median_hours, five.values], [5, 3, null]);
  });
});

describe("Work package guideline (K-64, issue #46)", () => {
  const usage = (minutes, claude = 100) => ({ agents: { claude: { tokens: claude }, codex: { tokens: 5 } }, active_minutes: minutes, review_threads: 2 });
  const size = (product, complete = true) => ({ product: { added: product, removed: 0 }, tests: { added: 40, removed: 0 }, docs: { added: 7, removed: 1 }, files: 3, complete });
  const pr = (number, closes, extra = {}) => ({ number, closes, state: "merged", size_current: true, author: "dev", reviews: [{ reviewer: "codex-bot", state: "REQUEST_CHANGES" }, { reviewer: "codex-bot", state: "APPROVED" }, { reviewer: "dev", state: "COMMENT" }], ...extra });
  test("lines and agent time against 300 and 2 h; tests and docs do not count; unknown stays unknown", () => {
    const gitea = { issues: [iss(1), iss(2), iss(3)], pulls: [pr(10, [1], { size: size(120) }), pr(11, [2], { size: size(450) }), pr(12, [3], { size: size(200, false) })], truncated: [] };
    const rows = guideline({ 1: usage(60), 2: usage(150), 99: usage(5) }, gitea);
    const by = Object.fromEntries(rows.map((r) => [r.issue, r]));
    assert.deepEqual([by[1].lines, by[1].lines_tests, by[1].lines_docs, by[1].lines_state, by[1].minutes_state, by[1].reviews], [120, 40, 8, "within", "within", 2]);
    assert.deepEqual([by[2].lines_state, by[2].minutes_state], ["above", "above"]);
    assert.deepEqual([by[3].lines_state, by[3].minutes, by[3].minutes_state], ["at_least", null, "unknown"], "an incomplete file list is never an all-clear");
    assert.deepEqual([by[99].in_gitea, by[99].lines_state, by[99].tokens.claude], [false, "unknown", 100], "a log issue unknown to Gitea is marked");
    assert.deepEqual(rows.map((r) => r.issue), [99, 3, 2, 1], "newest first");
  });

  test("a size from before the latest change of the PR is unknown, never within", () => {
    const rows = guideline({}, { issues: [iss(1)], pulls: [pr(10, [1], { size: size(20), size_current: false })], truncated: [] });
    assert.deepEqual([rows[0].lines, rows[0].lines_state], [null, "unknown"]);
  });

  test("without a closing PR the referencing PR counts", () => {
    const rows = guideline({}, { issues: [iss(30)], pulls: [pr(45, [], { state: "open", refs: [30], size: size(80) })], truncated: [] });
    assert.deepEqual([rows[0].pull, rows[0].lines], [{ number: 45, state: "open", link: "refs" }, 80]);
  });

  test("with a truncated issue list a log issue is not called unknown to Gitea; without both sources null", () => {
    const rows = guideline({ 99: usage(5) }, { issues: [], pulls: [], truncated: ["issues"] });
    assert.equal(rows[0].in_gitea, null);
    assert.equal(guideline(null, null), null);
  });
});

describe("Decisions and approvals (K-11, K-13, AK-53-03)", () => {
  const c = (extra) => ({ id: 1, author: "bassix", created_at: "2026-10-25T10:00:00Z", approver: true, decision: false, approval: null, ...extra });
  test("decided with open implementation is not waiting; a follow-up question is unclear; no comment is waiting", () => {
    const decided = decisionState(iss(5, { kind: "decision", comments: [c({ decision: true })] }), [], true);
    assert.deepEqual([decided.state, decided.implementation, decided.waiting_hours], ["decided", "unclear", 2]);
    assert.equal(decisionState(iss(5, { kind: "decision", comments: [c({})] }), [], true).state, "unclear");
    assert.equal(decisionState(iss(5, { kind: "decision", comments: [] }), [], true).state, "waiting");
    assert.equal(decisionState(iss(5, { kind: "decision", comments: [c({ approver: false, decision: true })] }), [], true).state, "waiting");
    assert.equal(decisionState(iss(5, { kind: "decision", comments: [] }), [], false).state, "unknown");
  });

  test("approval counts only with an SHA that resolves to a tag", () => {
    const tags = [{ name: "v0.1.0", sha: "abc1234def" }];
    const release = (comments) => iss(8, { kind: "release", comments });
    assert.equal(releaseApprovals([release([c({ approval: "abc1234" })])], tags, true)[0].tag, "v0.1.0");
    assert.equal(releaseApprovals([release([c({ approval: "fff9999" })])], tags, true)[0].state, "not_approved");
    assert.equal(releaseApprovals([release([c({ approval: "abc1234", approver: false })])], tags, true)[0].state, "not_approved");
  });
});

describe("Blockers, CI rate and acceptance (K-43, K-32, K-40)", () => {
  test("changes requested and red status at an open head, waiting decisions and stale sources are blockers", () => {
    const changes = pr(1, { reviews: [{ id: 1, reviewer: "codex-bot", state: "REQUEST_CHANGES", commit: "H", at: "1", dismissed: false, stale: false }], status: { state: "red" } });
    const list = blockers([{ id: "git", status: "fresh" }, { id: "gitea", status: "stale" }], [changes, pr(2)], [{ number: 7, state: "waiting" }]);
    assert.deepEqual(list.map((b) => b.kind), ["source", "review", "status", "decision"]);
  });

  test("CI rate over completed runs of 7 days; without runs no rate", () => {
    const now = new Date("2026-10-25T12:00:00Z");
    const run = (conclusion, startedAt = "2026-10-25T10:00:00Z") => ({ status: "completed", conclusion, started_at: startedAt });
    assert.deepEqual(ciRate([run("success"), run("failure"), run("success", "2026-10-01T00:00:00Z")], now), { completed: 2, success: 1, cancelled: 0, skipped: 0, other: 0, rate: 50, reason: null });
    const mixed = ciRate([run("success"), run("failure"), run("cancelled"), run("cancelled"), run("skipped")], now);
    assert.deepEqual([mixed.rate, mixed.completed, mixed.cancelled, mixed.skipped], [50, 2, 2, 1], "cancelled and skipped runs stay out of the rate");
    assert.equal(ciRate([run("cancelled")], now).rate, null);
    const withOther = ciRate([run("success"), run("neutral"), run("cancelled")], now);
    assert.equal(withOther.completed + withOther.cancelled + withOther.skipped + withOther.other, 3, "every completed run is accounted for");
    assert.equal(withOther.other, 1);
    assert.equal(ciRate([], now).rate, null);
    assert.equal(ciRate(null, now), null);
  });

  test("acceptance: present from the issue checklist, reported in the PR, checked with an approval at the head", () => {
    const approved = pr(3, { closes: [1], reviews: [{ id: 1, reviewer: "codex-bot", state: "APPROVED", commit: "H", at: "1", dismissed: false, stale: false }] });
    const reported = pr(4, { closes: [2], checklist: { done: 2, total: 2 } });
    const rows = acceptanceState([iss(1, { checklist: { done: 1, total: 2 } }), iss(2), iss(3, { checklist: { done: 0, total: 1 } }), iss(4)], [approved, reported]);
    assert.deepEqual(rows.map((r) => r.state), ["checked", "reported", "present", "unknown"]);
  });
});

describe("Metrics without Gitea (AK-53-10)", () => {
  test("every Gitea metric is null with the cause, nothing is 0", () => {
    const metrics = buildMetrics({}, [{ id: "gitea", status: "unavailable", reason: "no read token (MCR_GITEA_TOKEN)" }]);
    for (const id of ["K-01", "K-04", "K-11", "K-22", "K-24", "K-30", "K-33", "K-70", "K-71", "K-84"]) {
      assert.equal(metrics[id].value, null, id);
      assert.match(metrics[id].unknown_reason, /no read token/, id);
    }
  });
});

describe("Stale Gitea source (#1207)", () => {
  const gitea = { issues: [], pulls: [pr(9, { state: "merged", merged_at: "2026-11-12T10:00:00Z" })], milestones: [], runs: [], branches: {}, version: "1" };
  test("a stale source keeps its cached values but names the time they are from, also on the day series", () => {
    const state = { id: "gitea", status: "stale", last_success_at: "2026-11-12T14:15:25.498Z" };
    const metrics = buildMetrics({ gitea }, [state], new Date("2026-11-13T15:00:00Z"));
    for (const id of ["K-04", "K-08", "K-24", "K-84"]) assert.match(metrics[id].incomplete, /stale, data as of 2026-11-12T14:15:25/, id);
  });
  test("a fresh source adds no stale note", () => {
    const metrics = buildMetrics({ gitea }, [{ id: "gitea", status: "fresh" }], new Date("2026-11-13T15:00:00Z"));
    assert.equal(metrics["K-04"].incomplete, null);
  });
});

describe("Aborted review runs (K-25)", () => {
  test("a codex review run without a Gitea review at its head is aborted; a PR without fetched reviews is unknown", () => {
    const log = (pr, head, thread) => ({ sender: "codex", role: "review-pr", pr, head_sha: head, thread });
    const pulls = [{ number: 1, reviews: [{ commit: "aaaaaaa1111" }] }, { number: 2, reviews: null }];
    assert.deepEqual(abortedReviews([log(1, "aaaaaaa1111", "t1"), log(1, "bbbbbbb2222", "t2"), log(2, "ccccccc", "t3"), { sender: "claude-code", role: "review-pr", pr: 1, head_sha: "x" }], pulls), { runs: 3, aborted: 1, unknown: 1 });
  });
});

describe("Deltas (K-07, AK R-53-10)", () => {
  const entry = (revision, at, prompts, merges) => ({ revision, published_at: at, summary: { prompts, log_events: prompts * 2, merges, reviews: 0, tokens: { claude: prompts * 10, codex: null, ollama: 0 } } });
  test("compared with the last revision at least 24 h older; unknown parts stay null", () => {
    const history = [entry(1, "2026-10-23T10:00:00Z", 1, 0), entry(2, "2026-10-24T09:00:00Z", 5, 1), entry(3, "2026-10-25T09:00:00Z", 9, 3)];
    const result = deltas(history, history[2], new Date("2026-10-25T10:00:00Z"));
    assert.deepEqual([result.since_revision, result.full_day, result.values.prompts, result.values.merges, result.values.tokens], [2, true, 4, 2, { claude: 40, codex: null, ollama: 0 }]);
  });

  test("a shorter history uses the oldest revision and says it is not a full day; one revision gives no values", () => {
    const history = [entry(1, "2026-10-25T08:00:00Z", 1, 0), entry(2, "2026-10-25T09:00:00Z", 3, 0)];
    const result = deltas(history, history[1], new Date("2026-10-25T10:00:00Z"));
    assert.deepEqual([result.since_revision, result.full_day, result.values.prompts], [1, false, 2]);
    assert.equal(deltas([history[0]], history[0], new Date()).values, null);
    assert.equal(deltas([], null, new Date()), null);
  });

  test("the store keeps one summary per revision across a restart", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-history-"));
    try {
      const store = new SnapshotStore(dir);
      store.load();
      store.publish({ content: { summary: { prompts: 1 } }, contentHash: "a", publishedAt: "2026-10-25T08:00:00Z" });
      store.publish({ content: { summary: { prompts: 2 } }, contentHash: "b", publishedAt: "2026-10-25T09:00:00Z" });
      const again = new SnapshotStore(dir);
      again.load();
      assert.deepEqual(again.history.map((e) => [e.revision, e.summary.prompts]), [[1, 1], [2, 2]]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Findings of the independent review (2026-10-25), metrics", () => {
  test("M3: sprint totals come from the milestone counters, also when the issue list is truncated", () => {
    const gitea = { issues: [iss(1, { state: "closed" })], pulls: [], milestones: [{ ...ms(1, "sprint-01"), open_issues: 3, closed_issues: 2 }] };
    const [one] = sprintProgress(plan, gitea, false);
    assert.deepEqual([one.closed, one.open, one.percent, one.closed_with_merged_pr, one.issues_listed_complete], [2, 3, 40, null, false]);
  });

  test("M3: metrics from a truncated list carry the reason", () => {
    const gitea = { issues: [], pulls: [], milestones: [], truncated: ["pulls"], branches: {}, approvers_configured: false, tags: [] };
    const metrics = buildMetrics({ gitea }, [{ id: "gitea", status: "partial" }]);
    assert.match(metrics["K-71"].incomplete, /pagination incomplete/);
    assert.match(metrics["K-70"].incomplete, /pulls pagination incomplete/);
  });

  test("m6, m10: an outdated or closed approval does not make acceptance checked", () => {
    const approval = [{ id: 1, reviewer: "codex-bot", state: "APPROVED", commit: "H", at: "1", dismissed: false, stale: false }];
    const outdated = pr(3, { closes: [1], reviews: approval, reviews_current: false });
    const closed = pr(4, { closes: [2], reviews: approval, state: "closed" });
    assert.equal(outdated.review.outdated, true);
    const rows = acceptanceState([iss(1), iss(2)], [outdated, closed]);
    assert.deepEqual(rows.map((r) => r.state), ["unknown", "unknown"]);
  });
});

describe("Findings of the independent review (2026-10-25), deltas and history", () => {
  test("M4: merges and reviews are null while the PR list is truncated or reviews are pending", async () => {
    const { summaryOf } = await import("../metrics/project.mjs");
    const pulls = [{ state: "merged", reviews: [{}], reviews_current: true }];
    assert.deepEqual(summaryOf({ objects: { gitea: { pulls, truncated: [], pending: { reviews: 0 } } } }).merges, 1);
    assert.equal(summaryOf({ objects: { gitea: { pulls, truncated: ["pulls"], pending: { reviews: 0 } } } }).merges, null);
    assert.equal(summaryOf({ objects: { gitea: { pulls, truncated: [], pending: { reviews: 2 } } } }).reviews, null);
  });

  test("m11: the history keeps at most one entry per 5 minutes", () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-history-"));
    try {
      const store = new SnapshotStore(dir);
      store.load();
      const at = (min) => new Date(Date.UTC(2026, 9, 25, 10, min)).toISOString();
      [0, 1, 2, 3, 6, 7, 12].forEach((min, i) => store.publish({ content: { summary: { prompts: i } }, contentHash: String(i), publishedAt: at(min) }));
      assert.deepEqual(store.history.map((e) => e.published_at.slice(11, 16)), ["10:00", "10:03", "10:07", "10:12"]);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("PR of an issue (issue #46)", () => {
  const pr = (number, state, closes = [], refs = []) => ({ number, state, closes, refs });
  test("closing PR first (merged before open), otherwise a referencing PR, marked as such", () => {
    const pulls = [pr(1, "open", [30]), pr(2, "merged", [30]), pr(3, "open", [], [31]), pr(4, "closed", [32])];
    assert.deepEqual([pullOfIssue(pulls, 30).pull.number, pullOfIssue(pulls, 30).link], [2, "closes"]);
    assert.deepEqual([pullOfIssue(pulls, 31).pull.number, pullOfIssue(pulls, 31).link], [3, "refs"]);
    assert.equal(pullOfIssue(pulls, 32).pull.state, "closed");
    assert.deepEqual(pullOfIssue(pulls, 99), { pull: null, link: null });
  });

  test("the snapshot gives every issue its PR, so all views use the same rule", () => {
    const view = giteaView({ issues: [iss(30), iss(99)], pulls: [{ ...pr(45, "open", [], [30]), author: "dev", head_sha: "a", reviews: [] }] });
    assert.deepEqual(view.issues.map((i) => i.pull), [{ number: 45, state: "open", link: "refs" }, null]);
  });
});

// Kept in the existing CI entry point so every source/view regression runs in Tests · Tooling.
describe("Source and view truth (#602)", () => {
  const gitea = { url: "https://git.example.test", owner: "test", repo: "test", token: "synthetic-canary" };
  const release = (tag) => ({ tag_name: tag, published_at: "2026-01-02T12:00:00Z", draft: false, prerelease: false });
  const milestone = (id, title, extra = {}) => ({ id, title, state: "open", open_issues: 1, closed_issues: 0, ...extra });
  const issue = (number, label, state = "open") => ({ number, kind: "feature", state, labels: [label], milestone: { id: 3, title: "v0.5.0" } });

  function api({ pages = {}, failure = null } = {}) {
    const calls = [];
    return { calls, fetchImpl: async (url, options) => {
      const u = new URL(url);
      const path = u.pathname.replace("/api/v1/repos/test/test", "");
      const page = Number(u.searchParams.get("page") ?? 1);
      calls.push({ path, page });
      assert.equal(options.redirect, "error");
      if (failure?.path === path && failure.page === page) return new Response("{}", { status: failure.status });
      if (pages[path]) {
        const all = pages[path];
        // Server caps pages below the requested limit; only the Link header proves continuation.
        const headers = { link: `<https://foreign.example.test/stolen?page=${page}>; rel="${page < all.length ? "next" : "prev"}"`, "x-total-count": String(all.flat().length) };
        return Response.json(all[page - 1] ?? [], { headers });
      }
      if (path === "/actions/runs") return Response.json({ workflow_runs: [] });
      if (path.startsWith("/branches/")) return Response.json({ commit: { id: "abc1234" } });
      if (path === "/api/v1/version") return Response.json({ version: "test" });
      return Response.json([]);
    } };
  }

  test("polling metadata preserves historical snapshots, expiry and restart evidence (B1)", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-poll-history-"));
    let now = new Date("2026-11-05T12:00:00Z");
    t.mock.method(Date, "now", () => now.getTime());
    const raw = { number: 1, title: "Stable PR", state: "open", user: { login: "dev" }, head: { sha: "head" }, updated_at: "same" };
    const fake = api({ pages: { "/pulls": [[raw]] } });
    let status = "success";
    const paths = [];
    const fetchImpl = async (url, options) => {
      const path = new URL(url).pathname;
      paths.push(path);
      if (path.endsWith("/status")) return Response.json(new URL(url).searchParams.get("page") === "2"
        ? { sha: "head", statuses: null, total_count: 0, state: "pending" } : { statuses: [{ context: "CI", status }] });
      return fake.fetchImpl(url, options);
    };
    const adapter = () => createGiteaAdapter({ gitea, fetchImpl });
    try {
      const store = new SnapshotStore(dir, { maxRevisions: 2 });
      store.load();
      const collector = new Collector({ adapters: [adapter()], store, intervalS: 30, clock: () => now });
      await collector.runCycle("start");
      const first = store.current;
      const requests = new Set();
      for (let cycle = 1; cycle <= 8; cycle += 1) {
        now = new Date(now.getTime() + 30000);
        await collector.runCycle();
        requests.add(collector.states.get("gitea").data.requests);
      }
      assert.ok(store.db.prepare("SELECT revision FROM snapshots WHERE revision=?").get(first.revision), "polling must not evict retained historical states");
      assert.deepEqual(store.db.prepare("SELECT revision FROM snapshots").all().map((row) => row.revision), [1]);
      assert.equal(store.current.content_hash, first.content_hash);
      assert.equal(store.current.revision, 1);
      assert.equal(store.pruned.snapshots, 0);
      assert.ok(requests.size > 1, "status/review expiry changes polling request counts");
      const saved = store.restoredSources.gitea;
      assert.equal(saved.data.pulls[0].status_observed_at, now.getTime());
      assert.equal(saved.data.pulls[0].reviews_observed_at, now.getTime());
      assert.ok(saved.data.requests > 0, "polling diagnostics remain in source persistence");
      assert.equal("requests" in store.current.objects.gitea, false);
      assert.equal("status_observed_at" in store.current.objects.gitea.pulls[0], false);
      assert.equal("reviews_observed_at" in store.current.objects.gitea.pulls[0], false);

      const restored = new SnapshotStore(dir, { maxRevisions: 2 });
      restored.load();
      const restarted = new Collector({ adapters: [adapter()], store: restored, intervalS: 30, clock: () => now });
      const before = paths.length;
      await restarted.runCycle("start");
      assert.equal(paths.slice(before).some((path) => path.endsWith("/status") || path.endsWith("/reviews")), false, "recent persisted evidence stays valid after restart");
      assert.equal(restored.current.revision, 1);
      status = "failure";
      now = new Date(now.getTime() + 30000);
      await restarted.runCycle();
      assert.equal(restored.current.revision, 2, "a real CI outcome change still creates a revision");
      assert.equal(restored.current.objects.gitea.pulls[0].status.state, "red");
      assert.equal(restored.pruned.snapshots, 0);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  test("release pagination follows server-capped lists, keeps history, and never follows external Link URLs", async () => {
    const fake = api({ pages: { "/releases": [[release("v0.2.0")], [release("v0.1.0")]], "/tags": [[{ name: "v0.1.0", commit: { id: "abc1234" } }, { name: "v0.2.0", commit: "def1234" }]] } });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.fetchImpl });
    for (let cycle = 0; cycle < 3; cycle += 1) {
      const before = fake.calls.length;
      const result = await adapter.run();
      assert.deepEqual(result.data.releases.map((r) => r.tag), ["v0.2.0", "v0.1.0"]);
      assert.deepEqual(result.data.tags.map((t) => t.sha), ["abc1234", "def1234"]);
      assert.ok(fake.calls.length - before <= 16);
      assert.ok(!result.data.truncated.includes("releases"));
      assert.ok(!JSON.stringify(result).includes(gitea.token));
    }
  });

  test("failed continuation, malformed list and exhausted pagination name their cause", async () => {
    const fake = api({ pages: { "/releases": [[release("v0.2.0")], [release("v0.1.0")]] }, failure: { path: "/releases", page: 2, status: 404 } });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.fetchImpl }).run();
    assert.match(result.data.parts_failed.releases.message, /HTTP 404/);
    assert.ok(result.data.truncated.includes("releases"));
    const bad = api({ pages: { "/releases": [{ unexpected: [] }] } });
    const malformed = await createGiteaAdapter({ gitea, fetchImpl: bad.fetchImpl }).run();
    assert.equal(malformed.data.releases, null);
    assert.match(malformed.data.parts_failed.releases.message, /not a list/);
    const endless = api({ pages: { "/issues": Array.from({ length: 110 }, (_, n) => [{ number: n + 1, title: "Synthetic issue" }]) } });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: endless.fetchImpl });
    let last;
    for (let n = 0; n < 55; n += 1) last = await adapter.run();
    assert.equal(last.data.issues.length, 100, "detail list stays capped at 100 pages");
    assert.ok(endless.calls.some(c => c.path === "/issues" && c.page === 110), "only day counts continue to the last page");
    assert.equal(last.data.day_history.issues.reason, null);
    assert.match(last.notes.join(" "), /pagination incomplete/);
  });

  test("fresh first-page records win over cached duplicates and history has a byte budget", async () => {
    const pages = { "/releases": [[release("v0.2.0")], [release("v0.1.0")]] };
    const fake = api({ pages });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.fetchImpl });
    await adapter.run();
    pages['/releases'][0] = [{ ...release("v0.1.0"), name: "Fresh publication name" }];
    const next = await adapter.run();
    assert.equal(next.data.releases.find((r) => r.tag === "v0.1.0").name, "Fresh publication name");
    const oversized = api({ pages: { '/releases': [[{ ...release('v0.1.0'), body: 'synthetic'.repeat(100) }]] } });
    const bounded = await createGiteaAdapter({ gitea, fetchImpl: oversized.fetchImpl, limits: { ...FETCH_LIMITS, historyBytes: 300 } }).run();
    assert.equal(bounded.data.parts_failed.releases.code, 'TOO_LARGE');
    assert.equal(bounded.data.releases, null);
  });

  test("new arrivals do not evict known history while page boundaries move", async () => {
    const pages = { '/releases': [[release('v0.3.0')], [release('v0.2.0')], [release('v0.1.0')]] };
    const fake = api({ pages });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.fetchImpl });
    assert.equal((await adapter.run()).data.releases.length, 3);
    pages['/releases'].unshift([release('v0.4.0')]);
    const growing = await adapter.run();
    assert.deepEqual(new Set(growing.data.releases.map(r => r.tag)), new Set(['v0.1.0', 'v0.2.0', 'v0.3.0', 'v0.4.0']));
    const settled = await adapter.run();
    assert.equal(settled.data.releases.length, 4);
    pages['/releases'] = [[release('v0.4.0')]];
    const removed = await adapter.run();
    assert.deepEqual(removed.data.releases.map(r => r.tag), ['v0.4.0'], 'a completed sweep still removes deleted records');
  });

  test("a just-published release still marked active is pending information, not a conflict, until the grace period ends (#1286)", () => {
    const at = Date.parse("2026-11-14T12:00:00Z");
    const live = (hours) => ({ issues: [], pulls: [], releases: [{ tag: "v0.4.0", published_at: new Date(at - hours * 3600000).toISOString() }], milestones: [milestone(2, "v0.4.0")] });
    const plan = { sprints: [{ number: null, release: "v0.4.0", state: "active" }] };
    const fresh = sprintProgress(plan, live(1), true, new Date(at));
    assert.equal(fresh[0].conflict, null);
    assert.match(fresh[0].table_update_pending, /table update pending/);
    const current = currentSprint(fresh);
    assert.equal(current.value, "v0.4.0");
    assert.equal(current.reason, null);
    const old = sprintProgress(plan, live(7), true, new Date(at));
    assert.match(old[0].conflict, /plan\/README.md still marks v0.4.0 active/);
    assert.equal(currentSprint(old).value, null);
  });

  test("releases come from milestones; stale plan rows and unmapped open milestones are visible conflicts", () => {
    const live = { issues: [], pulls: [], releases: [{ tag: "v0.4.0" }], milestones: [milestone(1, "sprint-01", { state: "closed" }), milestone(2, "v0.4.0"), milestone(3, "v0.5.0"), milestone(5, "backlog"), milestone(6, "v1.6.0")] };
    const plan = { sprints: [{ number: null, release: "v0.4.0", state: "completed" }, { number: null, release: "v0.5.0", state: "active", goal: "Build-out" }] };
    const progress = sprintProgress(plan, live, true);
    assert.deepEqual(currentSprint(progress), { value: "v0.5.0", release: "v0.5.0", label: "v0.5.0", candidates: ["v0.5.0"], reason: null });
    assert.equal(progress.find((s) => s.number === "v0.5.0").goal, "Build-out");
    assert.match(progress.find((s) => s.number === "v1.6.0").conflict, /no row in the plan/);
    const stale = sprintProgress({ sprints: plan.sprints.map((s) => ({ ...s, state: s.release === "v0.4.0" ? "active" : "planned" })) }, live, true);
    assert.match(stale.find((s) => s.number === "v0.4.0").conflict, /plan\/README.md.*active/);
    assert.equal(currentSprint(stale).value, null);
    assert.match(currentSprint(stale).reason, /release is published/);
    assert.ok(progress.some((s) => s.number === "backlog"));
    const partial = sprintProgress(plan, { ...live, truncated: ["issues", "pulls"] }, false);
    assert.equal(partial.find((s) => s.number === "v0.5.0").percent, 0, "milestone counters remain authoritative");
    for (const unavailable of [{ ...live, releases: null }, { ...live, truncated: ["releases"] }, { ...live, milestones: live.milestones.map((m) => m.id === 3 ? { ...m, state: "closed" } : m) }]) {
      assert.equal(currentSprint(sprintProgress(plan, unavailable, false)).value, null, "missing publication evidence or a closed milestone must not become the current release");
    }
    assert.equal(currentSprint(sprintProgress(null, { ...live, releases: null }, false)).value, null);
  });

  test("plan status annotations preserve the canonical active row and its original explanation", () => {
    const source = "## Sprints\n| Sprint | Goal | Backlog | Release | State |\n|---|---|---|---|---|\n| 5 | Review | | v0.4.0 | done, released 2026-11-05 (tag v0.4.0) |\n| 6 | Build-out | | v0.5.0 | active, sprint 1 of 2 |\n";
    const parsed = parsePlanReadme(source);
    assert.equal(parsed.sprints[0].state, "completed");
    assert.equal(parsed.sprints[1].state, "active");
    assert.equal(parsed.sprints[1].state_detail, "active, sprint 1 of 2");
    assert.throws(() => parsePlanReadme(source.replace("active, sprint 1 of 2", "activeish")), /valid State/);
  });

  test("reported checks distinguish unreported, unspecified, skipped, and outcomes on later check lines", () => {
    assert.equal(reportedCheck("No validation evidence."), null);
    assert.deepEqual(reportedCheck("- `make check-fast`"), { state: "not_stated", sha: null, command: "make check-fast" });
    assert.equal(reportedCheck("make check\nmake check-fast passed at abc1234").state, "green");
    assert.equal(reportedCheck("make check-fast passed\nmake check failed").state, "red");
    assert.equal(reportedCheck("make check skipped (not green)").state, "skipped");
    assert.equal(reportedCheck("make check not passed").state, "red");
    assert.equal(reportedCheck("make check: 20 passed, 0 failed").state, "green");
    assert.equal(reportedCheck("make check must pass").state, "not_stated");
  });

  test("release planning is read from recent comment pages before filling older gaps", async () => {
    const comments = [[{ id: 1, body: "Old discussion" }], [{ id: 2, body: "**Sprint 1 goal:** Outdated goal.\n| #81 | 5 |" }], [{ id: 3, body: "**Sprint 1 goal:** Build the customer starter.\n| #81 | 5 |" }]];
    const fake = api({ pages: { "/issues": [[{ number: 90, title: "Release v0.5.0", updated_at: "2026-01-02T12:00:00Z", comments: 3 }]], "/issues/90/comments": comments } });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.fetchImpl });
    const first = await adapter.run();
    assert.equal(first.data.issues[0].comments_current, false);
    const second = await adapter.run();
    assert.equal(second.data.issues[0].comments.at(-1).sprints[0].goal, "Build the customer starter.");
    const third = await adapter.run();
    assert.equal(third.data.issues[0].comments_current, true);
    assert.deepEqual(fake.calls.filter((c) => c.path === "/issues/90/comments").map((c) => c.page), [1, 3, 2]);
  });

  test("comment pagination also continues when the API provides Link but no total count", async () => {
    const fake = api({ pages: { "/issues": [[{ number: 90, title: "Release v0.5.0", updated_at: "same", comments: 3 }]], "/issues/90/comments": [[{ id: 1 }], [{ id: 2 }], [{ id: 3 }]] } });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: async (...args) => { const response = await fake.fetchImpl(...args); response.headers.delete("x-total-count"); return response; } });
    await adapter.run();
    await adapter.run();
    const result = await adapter.run();
    assert.deepEqual(result.data.issues[0].comments.map((c) => c.id), [1, 2, 3]);
    assert.equal(result.data.issues[0].comments_current, true);
  });

  test("Gitea Actions terminal statuses feed the CI rate and lead time requires a merged closing PR", () => {
    const run = normalizeRun({ id: 1, status: "success", started_at: "2026-01-02T10:00:00Z" });
    assert.equal(ciRate([run], new Date("2026-01-02T11:00:00Z")).rate, 100);
    const metrics = buildMetrics({ gitea: { issues: [{ number: 1, state: "closed", created_at: "2026-01-02T10:00:00Z", closed_at: "2026-01-02T11:00:00Z" }], pulls: [], milestones: [], tags: [], branches: {} } });
    assert.equal(metrics["K-70"].value.count, 0);
  });

  test("CI reruns and reviews refresh even when Gitea leaves the PR updated_at unchanged", () => {
    const cache = { status: new Map([["head", { updated_at: "same", observed_at: 1, status: { state: "present_green_required_unknown" } }]]), reviews: new Map([[1, { updated_at: "same", observed_at: 1, reviews: [] }]]), files: new Map([[1, { updated_at: "same" }]]), comments: new Map() };
    const due = dueDetails({ pulls: [{ number: 1, state: "open", head: { sha: "head" }, updated_at: "same" }], issues: [], cache, page: 50, approvers: new Set(), now: 70000 });
    assert.equal(due.status.length, 1);
    assert.equal(due.reviews.length, 1);
    due.status[0].apply({ statuses: [{ status: "failure", context: "CI" }] });
    assert.equal(cache.status.get("head").status.state, "red");
  });

  test("unavailable milestones name their endpoint failure and old observations are not current blockers", () => {
    const data = { issues: [], pulls: [], milestones: null, releases: [], tags: [], branches: {}, parts_failed: { milestones: { message: "Gitea /milestones: HTTP 403" } } };
    const metrics = buildMetrics({ gitea: data });
    assert.equal(metrics["K-01"].value, null);
    assert.match(metrics["K-01"].unknown_reason, /milestones: HTTP 403/);
    const pull = { number: 1, state: "open", head_sha: "abc1234", review: { state: "changes_requested", outdated: true }, status: { state: "red" }, status_outdated: true };
    assert.deepEqual(blockers([], [pull], []), []);
    assert.equal(blockers([], [{ ...pull, review: { ...pull.review, outdated: false }, status_outdated: false }], []).length, 2);
  });

  test("malformed detail responses report format failures rather than absent evidence", async () => {
    const rawPull = { number: 1, state: "open", head: { sha: "abc1234" }, updated_at: "same" };
    const rawIssue = { number: 90, title: "Release v0.5.0", comments: 1, updated_at: "same" };
    const fake = api({ pages: { "/pulls": [[rawPull]], "/issues": [[rawIssue]], "/pulls/1/reviews": [{ invalid: [] }], "/issues/90/comments": [{ invalid: [] }] } });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.fetchImpl }).run();
    for (const key of ["status:1", "reviews:1", "comments:90"]) assert.equal(result.data.parts_failed[key].code, "FORMAT");
    assert.equal(result.data.pulls[0].reviews_current, false);
    assert.match(result.data.pulls[0].reviews_reason, /answer is not a list/);
    assert.match(result.data.issues[0].comments_reason, /answer is not a list/);
  });

  test("server-capped detail lists do not claim complete reviews or product line counts", async () => {
    const rawPull = { number: 1, state: "open", head: { sha: "abc1234" }, updated_at: "same" };
    const fake = api({ pages: { "/pulls": [[rawPull]], "/pulls/1/reviews": [[{ id: 1, state: "APPROVED", commit_id: "abc1234" }], [{ id: 2 }]], "/pulls/1/files": [[{ filename: "mcr/a.js", additions: 1, deletions: 0 }], [{ filename: "mcr/b.js", additions: 2, deletions: 0 }]] } });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.fetchImpl }).run();
    const pull = result.data.pulls[0];
    assert.equal(pull.reviews_current, false);
    assert.match(pull.reviews_reason, /pagination incomplete/);
    assert.equal(pull.size.complete, false);
  });

  test("CHANGELOG collection uses bounded source files and reports missing files", async () => {
    const root = mkdtempSync(join(tmpdir(), "mcr-truth-"));
    try {
      mkdirSync(join(root, "plan"));
      writeFileSync(join(root, "plan/README.md"), "## Sprints\n| Sprint | Goal | Backlog |\n|---|---|---|\n| 1 | Test | |\n");
      const adapter = createPlanAdapter({ root });
      assert.equal((await adapter.run()).data.changelog_reason, "file missing: CHANGELOG.md");
      writeFileSync(join(root, "CHANGELOG.md"), "## [Unreleased]\n## [0.2.0] - 2026-01-02\n## [v0.1.0]\n");
      assert.deepEqual((await adapter.run()).data.changelog, [{ release: "v0.2.0", date: "2026-01-02" }, { release: "v0.1.0", date: null }]);
    } finally { rmSync(root, { recursive: true, force: true }); }
  });

  // Minimal DOM: all dynamic content is text, and any HTML injection would throw.
  class Element {
    constructor(tag) { this.tag = tag; this.children = []; this.dataset = {}; this.attributes = {}; this.classList = { add() {} }; this.text = ""; }
    set textContent(value) { this.text = String(value); this.children = []; }
    get textContent() { return this.text + this.children.map((c) => c.textContent).join(""); }
    set innerHTML(_) { throw Error("HTML sink"); }
    get rows() { return this.children; }
    get cells() { return this.children; }
    setAttribute(name, value) { this.attributes[name] = String(value); }
    addEventListener() {}
    append(...nodes) { this.children.push(...nodes); }
    replaceChildren(...nodes) { this.children = nodes; }
  }

  test("adapter pagination never hides the verified active release; counters stay authoritative (#664)", async () => {
    const raw = (number, milestoneId = 3, state = "open") => ({ number, title: `Issue ${number}`, state, labels: [], milestone: { id: milestoneId, title: milestoneId === 3 ? "v0.5.0" : "backlog" } });
    const pages = { "/issues": [[raw(81)], [raw(82, 3, "closed")], [raw(70, 5)], [raw(69, 5)]], "/milestones": [[milestone(3, "v0.5.0", { open_issues: 1, closed_issues: 1 })]], "/releases": [[release("v0.4.0")]] };
    const fake = api({ pages });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.fetchImpl });
    const plan = { sprints: [{ number: null, release: "v0.5.0", state: "active", goal: "Build a customer project", documents: [] }] };
    const ids = ["view-dashboard", "db-sprint", "db-sprint-foot", "db-sprint-ring", "db-kpi-sprint-source"];
    const nodes = Object.fromEntries(ids.map((id) => [id, new Element(id)]));
    globalThis.document = { createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag), createTextNode: (text) => ({ textContent: text }), getElementById: (id) => nodes[id] };
    const dashboard = createDashboard();
    for (let cycle = 0; cycle < 4; cycle += 1) {
      if (cycle === 2) pages["/issues"].unshift([raw(99, 5)]);
      const result = await adapter.run();
      const metrics = buildMetrics({ gitea: result.data, plan });
      const current = metrics["K-01"].value;
      assert.equal(current.value, "v0.5.0");
      const state = { snapshot: { metrics, objects: { gitea: result.data } } };
      dashboard.render(state);
      const entry = entrySummary({ snapshot: state.snapshot, freshness: null }).summary.sprint;
      assert.equal(entry.release, "v0.5.0");
      assert.equal(nodes["db-sprint"].textContent, "v0.5.0");
      assert.match(nodes["db-sprint-foot"].textContent, /1 of 2 issues so far; finished issues are assigned at the cut · goal: Build a customer project/);
      assert.equal(entry.open, 1);
      assert.equal(entry.closed, 1);
      assert.equal(entry.percent, 50);
      assert.ok(fake.calls.length <= (cycle + 1) * 16, "keep the existing bounded request budget");
    }
  });

  test("sprint tile reports stale Gitea, suppresses early pre-cut percentage, and shows progress once five issues exist", (t) => {
    const now = Date.parse("2026-12-30T12:00:00Z");
    t.mock.method(Date, "now", () => now);
    const ids = ["view-dashboard", "db-sprint", "db-sprint-foot", "db-sprint-ring", "db-kpi-sprint-source"];
    const nodes = Object.fromEntries(ids.map((id) => [id, new Element(id)]));
    globalThis.document = { createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag), createTextNode: (text) => ({ textContent: text }), getElementById: (id) => nodes[id] };
    const dashboard = createDashboard();
    const ringFilled = () => nodes["db-sprint-ring"].children[0].children.some((c) => c.attributes.class === "ring-value");
    const plan = { sprints: [{ number: null, release: "v3.11.0", state: "active", goal: "Release tile honesty", documents: [] }] };
    const prevRelease = { tag: "v3.10.0", published_at: "2026-12-20T12:00:00Z", draft: false, prerelease: false };
    const renderTile = ({ open, closed, releases = [prevRelease], giteaSource }) => {
      const live = { issues: [], pulls: [], releases, milestones: [milestone(3, "v3.11.0", { open_issues: open, closed_issues: closed })], tags: [], branches: {} };
      const metrics = buildMetrics({ gitea: live, plan }, [giteaSource], new Date(now));
      dashboard.render({ snapshot: { metrics, objects: { gitea: live } }, freshness: { sources: [giteaSource] } });
    };

    // Case 1: stale status, failed status, or last_success_at older than ten minutes -> empty ring and no percentage.
    const staleAt = "2026-12-27T10:15:00Z";
    renderTile({ open: 1, closed: 1, giteaSource: { id: "gitea", status: "stale", last_success_at: staleAt, error: { message: "Gitea /pulls: response exceeds 2 MiB" } } });
    assert.equal(nodes["db-sprint"].textContent, "v3.11.0");
    assert.equal(ringFilled(), false);
    assert.equal(nodes["db-sprint-foot"].textContent, `Gitea not read since ${formatTime(staleAt)}: Gitea /pulls: response exceeds 2 MiB · last known: 1 of 2 issues closed`);
    assert.doesNotMatch(nodes["db-sprint-foot"].textContent, /%/);

    const recentAt = "2026-12-30T11:58:00Z";
    renderTile({ open: 2, closed: 3, giteaSource: { id: "gitea", status: "failed", last_success_at: recentAt, error: { message: "HTTP 502" } } });
    assert.equal(ringFilled(), false);
    assert.equal(nodes["db-sprint-foot"].textContent, `Gitea not read since ${formatTime(recentAt)}: HTTP 502 · last known: 3 of 5 issues closed`);

    const oldAt = "2026-12-30T11:45:00Z";
    renderTile({ open: 2, closed: 3, giteaSource: { id: "gitea", status: "fresh", last_success_at: oldAt } });
    assert.equal(ringFilled(), false);
    assert.equal(nodes["db-sprint-foot"].textContent, `Gitea not read since ${formatTime(oldAt)}: stale · last known: 3 of 5 issues closed`);

    // Case 2: fresh Gitea, fewer than five issues on an unreleased active milestone -> empty ring and pre-cut note.
    const freshAt = "2026-12-30T11:59:00Z";
    renderTile({ open: 1, closed: 1, giteaSource: { id: "gitea", status: "fresh", last_success_at: freshAt } });
    assert.equal(ringFilled(), false);
    assert.equal(nodes["db-sprint-foot"].textContent, "1 of 2 issues so far; finished issues are assigned at the cut · goal: Release tile honesty");
    assert.doesNotMatch(nodes["db-sprint-foot"].textContent, /%/);

    // Case 3: fresh Gitea with at least five issues, or an already published release -> normal percentage and ring.
    renderTile({ open: 3, closed: 2, giteaSource: { id: "gitea", status: "fresh", last_success_at: freshAt } });
    assert.equal(ringFilled(), true);
    assert.equal(nodes["db-sprint-foot"].textContent, "2 of 5 issues closed (40 %) · goal: Release tile honesty");

    const published = { tag: "v3.11.0", published_at: "2026-12-30T11:00:00Z", draft: false, prerelease: false };
    renderTile({ open: 1, closed: 1, releases: [prevRelease, published], giteaSource: { id: "gitea", status: "fresh", last_success_at: freshAt } });
    assert.equal(ringFilled(), true);
    assert.equal(nodes["db-sprint-foot"].textContent, "1 of 2 issues closed (50 %) · goal: Release tile honesty");
  });

  test("sprint tile reports stale Gitea when the active release milestone is missing from the snapshot", (t) => {
    const now = Date.parse("2026-12-30T12:00:00Z");
    t.mock.method(Date, "now", () => now);
    const ids = ["view-dashboard", "db-sprint", "db-sprint-foot", "db-sprint-ring", "db-kpi-sprint-source"];
    const nodes = Object.fromEntries(ids.map((id) => [id, new Element(id)]));
    globalThis.document = { createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag), createTextNode: (text) => ({ textContent: text }), getElementById: (id) => nodes[id] };
    const dashboard = createDashboard();
    const ringFilled = () => nodes["db-sprint-ring"].children[0].children.some((c) => c.attributes.class === "ring-value");
    const staleAt = "2026-12-27T10:15:00Z";
    const giteaSource = { id: "gitea", status: "stale", last_success_at: staleAt, error: { message: "Gitea /pulls: response exceeds 2 MiB" } };
    const plan = {
      sprints: [
        { number: null, release: "v3.11.0", state: "completed", goal: "Previous release", documents: [] },
        { number: null, release: "v3.12.0", state: "active", goal: "Next release", documents: [] },
      ],
    };
    const live = {
      issues: [],
      pulls: [],
      releases: [{ tag: "v3.10.0", published_at: "2026-12-20T12:00:00Z", draft: false, prerelease: false }],
      milestones: [milestone(3, "v3.11.0", { open_issues: 1, closed_issues: 4 })],
      tags: [],
      branches: {},
    };
    const metrics = buildMetrics({ gitea: live, plan }, [giteaSource], new Date(now));
    assert.equal(metrics["K-01"].value.value, null);
    assert.match(metrics["K-01"].value.reason, /matching Gitea milestone/);

    dashboard.render({ snapshot: { metrics, objects: { gitea: live } }, freshness: { sources: [giteaSource] } });

    const warning = `Gitea not read since ${formatTime(staleAt)}: Gitea /pulls: response exceeds 2 MiB`;
    assert.equal(nodes["db-sprint"].textContent, "unknown");
    assert.equal(ringFilled(), false);
    assert.equal(nodes["db-sprint-ring"].children[0].attributes["aria-label"], warning);
    assert.equal(nodes["db-sprint-foot"].textContent, warning);
    assert.equal(nodes["db-sprint-foot"].attributes.title, warning);
    assert.doesNotMatch(nodes["db-sprint-foot"].textContent, /matching Gitea milestone|last known/);
  });

  test("when only /milestones fails across two cycles, issues and pulls update and the sprint tile hides old counts with the error", async (t) => {
    const now = Date.parse("2026-12-30T12:00:00Z");
    t.mock.method(Date, "now", () => now);
    const ids = ["view-dashboard", "db-sprint", "db-sprint-foot", "db-sprint-ring", "db-kpi-sprint-source"];
    const nodes = Object.fromEntries(ids.map((id) => [id, new Element(id)]));
    globalThis.document = { createElement: (tag) => new Element(tag), createElementNS: (_, tag) => new Element(tag), createTextNode: (text) => ({ textContent: text }), getElementById: (id) => nodes[id] };
    const dashboard = createDashboard();
    const ringFilled = () => nodes["db-sprint-ring"].children[0].children.some((c) => c.attributes.class === "ring-value");
    const plan = { sprints: [{ number: null, release: "v3.11.0", state: "active", goal: "Release tile honesty", documents: [] }] };
    const rawIssue = (number) => ({ number, title: `Issue ${number}`, state: "open", labels: [], updated_at: "2026-12-30T11:00:00Z" });
    const rawPull = (number) => ({ number, title: `PR ${number}`, state: "closed", merged: true, merge_commit_sha: "a".repeat(40), merged_at: "2026-12-30T11:00:00Z", user: { login: "dev" }, head: { sha: `h${number}`, ref: `feature/${number}` }, base: { ref: "develop" }, updated_at: "2026-12-30T11:00:00Z" });

    for (const keepPrevious of [false, true]) {
      const pages = {
        "/issues": [[rawIssue(1)]],
        "/pulls": [[rawPull(10)]],
        "/milestones": [[milestone(3, "v3.11.0", { open_issues: 3, closed_issues: 2 })]],
        "/releases": [[release("v3.10.0")]],
      };
      const failure = { path: null, page: 1, status: 500 };
      const fake = api({ pages, failure });
      const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.fetchImpl, now: () => now });

      const first = await adapter.run({});
      assert.equal(first.partial, false, first.notes.join(" "));
      const firstSource = { id: "gitea", status: "fresh", last_success_at: "2026-12-30T11:59:00Z", notes: first.notes };
      const firstMetrics = buildMetrics({ gitea: first.data, plan }, [firstSource], new Date(now));
      dashboard.render({ snapshot: { metrics: firstMetrics, objects: { gitea: first.data } }, freshness: { sources: [firstSource] } });
      assert.equal(nodes["db-sprint"].textContent, "v3.11.0");
      assert.equal(ringFilled(), true);
      assert.equal(nodes["db-sprint-foot"].textContent, "2 of 5 issues closed (40 %) · goal: Release tile honesty");

      failure.path = "/milestones";
      let previous = first.data;
      for (const [nextIssue, nextPull] of [[2, 11], [3, 12]]) {
        pages["/issues"][0].push(rawIssue(nextIssue));
        pages["/pulls"][0].push(rawPull(nextPull));
        const result = await adapter.run(keepPrevious ? { previous } : {});
        assert.equal(result.partial, true);
        assert.deepEqual(result.data.issues.map((i) => i.number), pages["/issues"][0].map((i) => i.number));
        assert.deepEqual(result.data.pulls.map((p) => p.number), pages["/pulls"][0].map((p) => p.number));
        assert.equal(result.data.parts_failed.milestones.code, "SERVER");
        assert.equal(result.data.parts_failed.milestones.message, "Gitea /milestones: HTTP 500");
        if (keepPrevious) {
          assert.equal(result.data.retained.milestones, 1);
          assert.equal(result.data.milestones[0].closed_issues, 2);
        } else {
          assert.equal(result.data.milestones, null);
        }

        const source = { id: "gitea", status: "partial", last_success_at: "2026-12-30T12:00:00Z", notes: result.notes };
        const metrics = buildMetrics({ gitea: result.data, plan }, [source], new Date(now));
        assert.equal(metrics["K-01"].value, null);
        assert.equal(metrics["K-05"].value, null);
        assert.equal(metrics["K-01"].unknown_reason, "Gitea milestones could not be read: Gitea /milestones: HTTP 500");
        assert.equal(metrics["K-05"].unknown_reason, "Gitea milestones could not be read: Gitea /milestones: HTTP 500");

        dashboard.render({ snapshot: { metrics, objects: { gitea: result.data } }, freshness: { sources: [source] } });
        assert.equal(nodes["db-sprint"].textContent, "unknown");
        assert.equal(ringFilled(), false);
        assert.equal(nodes["db-sprint-foot"].textContent, "Gitea milestones could not be read: Gitea /milestones: HTTP 500");
        assert.equal(nodes["db-sprint-ring"].children[0].attributes["aria-label"], "Gitea milestones could not be read: Gitea /milestones: HTTP 500");
        assert.doesNotMatch(nodes["db-sprint-foot"].textContent, /2 of 5|%/);
        previous = result.data;
      }
    }
  });

  test("Phases and Evidence render real publication, tag-only evidence, source failures and unspecified checks", () => {
    const tables = { "sprint-table": new Element("table"), "release-table": new Element("table") };
    globalThis.document = { createElement: (tag) => new Element(tag), createTextNode: (text) => ({ textContent: text }), getElementById: (id) => tables[id] };
    const plan = { changelog: [{ release: "v0.1.0", date: "2026-01-02" }] };
    const live = { releases: [{ tag: "v0.1.0", published_at: "2026-01-02T12:00:00Z" }], tags: [{ name: "v0.1.0", sha: "abc1234" }, { name: "v0.2.0", sha: "def1234" }], milestones: [] };
    const state = { snapshot: { metrics: {}, objects: { gitea: live, plan } } };
    const releases = () => [...planningRecords(state.snapshot, "releases")];
    const rows = releases();
    assert.match(JSON.stringify(rows[0]), /v0.1.0.*Published.*abc1234.*2026-01-02/);
    assert.match(JSON.stringify(rows[1]), /v0.2.0.*Tag only; no published release entry.*def1234/);
    state.snapshot.objects.gitea = { ...live, releases: null, parts_failed: { releases: { message: "Gitea /releases: HTTP 404" } } };
    assert.match(JSON.stringify(releases()), /HTTP 404/);
    assert(releases().every(record => record.state === "unknown"));
    const pull = { number: 1, title: "<script>canary</script>", state: "open", review: { state: "unknown", reason: "Gitea /pulls/1/reviews: HTTP 403" }, status_reason: "Gitea /commits/head/status: HTTP 404", reported_check: reportedCheck("make check-fast"), head_sha: "abc1234" };
    const rendered = pullRow(null, pull, () => {}).textContent;
    assert.match(rendered, /<script>canary<\/script>/);
    assert.match(rendered, /HTTP 403/);
    assert.match(rendered, /HTTP 404/);
    assert.match(rendered, /result not stated in PR description/);
    assert.doesNotMatch(rendered, /unknown.*reported/);
    pull.review = { state: "approved", outdated: true, reason: "review refresh pending", reviewer: "previous-reviewer" };
    const staleReviewRow = pullRow(null, pull, () => {});
    assert.match(staleReviewRow.cells[4].textContent, /review refresh pending/);
    assert.doesNotMatch(staleReviewRow.cells[4].children[0].className, /tone-success/, "old approval observations must not be displayed as current success");
    state.snapshot.objects.gitea = { ...live, tags: [{ name: "v1.6.0" }, { name: "v0.3.10" }, { name: "v0.3.3" }, { name: "v1.0.0" }] };
    const versions = releases().sort((a,b) => a.title.localeCompare(b.title, "en", { numeric: true })).map(record => record.title);
    assert.deepEqual(versions, ["v0.1.0", "v0.3.3", "v0.3.10", "v1.0.0", "v1.6.0"]);
    state.snapshot.metrics['K-03'] = { value: { releases: [{ release: 'v1.0.0', after_sprint: 'after the build-out' }] } };
    const stable = releases().find(record => record.title === 'v1.0.0');
    assert.equal(stable.details[0][1], 'after the build-out');
    assert.equal(stable.details[1][1], 'Tag only; no published release entry');
  });
});
