// Tests for the Gitea reader and its rules (plan/50-control-room/52-gitea.md AK-52-01 to AK-52-07): fetch budget,
// error kinds, token isolation, PR state, effective review, check status. Gitea is a fake fetch in the process.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { compactIssue, compactPull, createGiteaAdapter, FETCH_LIMITS, scheduleDetails } from "../adapters/gitea.mjs";
import { Collector } from "../collector.mjs";
import { entrySummary } from "../entry-summary.mjs";
import { buildMetrics } from "../metrics/index.mjs";
import { SourceState } from "../source-state.mjs";
import { SnapshotStore } from "../store.mjs";
import { bodyFacts, effectiveReview, fileKind, linkedIssues, normalizeFiles, normalizeComment, normalizeIssue, normalizePull, normalizeStatus, reportedCheck } from "../metrics/gitea.mjs";
import { sourceStateLabel, sourceText } from "../../frontend/scripts/views/freshness.js";

const TOKEN = "mcr-read-token-canary-5f1e";
const gitea = { url: "https://git.example.test", owner: "bassix", repo: "basic", unavailableReason: null };
Object.defineProperty(gitea, "token", { value: TOKEN, enumerable: false });

const pull = (number, extra = {}) => ({ number, title: `PR ${number}`, state: "open", merged: false, user: { login: "dev" }, head: { sha: `h${number}`.padEnd(40, "0"), ref: `feature/${number}-x` }, base: { ref: "develop" }, body: `Closes #${number + 100}`, created_at: "2026-10-25T08:00:00Z", updated_at: `2026-10-25T09:00:0${number % 10}Z`, ...extra });
const issue = (number, extra = {}) => ({ number, title: `Issue ${number}`, state: "open", labels: [], user: { login: "po" }, body: "", created_at: "2026-10-25T07:00:00Z", updated_at: "2026-10-25T07:30:00Z", closed_at: null, comments: 0, ...extra });

// fakeGitea answers like the Gitea API; `routes` overrides single endpoints with a status, a body or a delay.
function fakeGitea({ issues = [issue(1)], pulls = [], routes = {}, delayMs = 0 } = {}) {
  const calls = [];
  let active = 0;
  let maxActive = 0;
  const impl = async (url, options) => {
    const path = new URL(url).pathname.replace("/api/v1/repos/bassix/basic", "").replace("/api/v1", "");
    calls.push({ path, url, options });
    active += 1;
    maxActive = Math.max(maxActive, active);
    try {
      const route = Object.entries(routes).find(([prefix]) => path.startsWith(prefix))?.[1];
      const wait = route?.delayMs ?? delayMs;
      if (wait) {
        await new Promise((resolve, reject) => {
          const timer = setTimeout(resolve, wait);
          options.signal?.addEventListener("abort", () => (clearTimeout(timer), reject(new Error("aborted"))), { once: true });
        });
      }
      if (route?.status) return new Response(route.body ?? "{}", { status: route.status, headers: route.headers });
      if (route?.raw !== undefined) return new Response(route.raw, { status: 200 });
      if (route?.json !== undefined) return Response.json(route.json);
      if (path === "/issues") return Response.json(issues);
      if (path === "/pulls") return Response.json(pulls);
      if (path === "/version") return Response.json({ version: "1.24.0" });
      if (path.startsWith("/branches/")) return Response.json({ name: "main", commit: { id: "m".repeat(40), timestamp: "2026-10-25T08:00:00Z" } });
      if (path === "/actions/runs") return Response.json({ workflow_runs: [], total_count: 0 });
      if (path.endsWith("/status")) return successfulStatus(url, path);
      if (path.endsWith("/reviews")) return Response.json([]);
      if (path.endsWith("/comments")) return Response.json([]);
      return Response.json([]);
    } finally {
      active -= 1;
    }
  };
  return { impl, calls, maxActive: () => maxActive };
}

const endStatus = sha => ({ sha, state: "pending", total_count: 0, statuses: null });
function successfulStatus(url, path) {
  if (new URL(url).searchParams.get("page") === "2") return Response.json(endStatus(path.split("/")[2]));
  return Response.json({ state: "success", statuses: [{ context: "check", status: "success" }] });
}

const greenPage = { state: "success", total_count: 50, statuses: Array.from({ length: 50 }, (_, i) => ({ context: String(i), status: "success" })) };

function statusFixture(pages, limits = FETCH_LIMITS) {
  const fake = fakeGitea({ pulls: [pull(1)] });
  const seen = [];
  const fetchImpl = (url, options) => {
    const target = new URL(url);
    if (!target.pathname.endsWith("/status")) return fake.impl(url, options);
    seen.push(target.search);
    return Promise.resolve(Response.json(pages.shift() ?? {}));
  };
  return { adapter: createGiteaAdapter({ gitea, fetchImpl, limits }), seen };
}

test("status contexts differing only at the last accepted character stay distinct", async () => {
  const prefix = "x".repeat(255);
  const names = [prefix + "a", prefix + "b"];
  const page = { statuses: names.map(context => ({ context, status: "success" })) };
  const { adapter } = statusFixture([page, endStatus(pull(1).head.sha), page]);
  const result = await adapter.run();
  assert.deepEqual(result.data.pulls[0].status.contexts.map(row => row.context), names);
});

test("context 51 overrides a green first page", async () => {
  const { adapter, seen } = statusFixture([greenPage, { statuses: [{ context: "last", state: "failure" }] }, endStatus(pull(1).head.sha), greenPage]);
  const result = await adapter.run();
  assert.equal(result.data.pulls[0].status.state, "red");
  assert.equal(result.data.pulls[0].status.contexts.length, 51);
  assert.deepEqual(seen, [1, 2, 3, 1].map(page => `?limit=50&page=${page}`));
});

test("a moving context restarts the scan and the highest id wins within a page", async () => {
  const changed = { statuses: [
    { context: "job", status: "pending", id: 2 }, { context: "job", status: "success", id: 1 },
  ] };
  const { adapter, seen } = statusFixture([greenPage, greenPage, changed, endStatus(pull(1).head.sha), changed]);
  const result = await adapter.run();
  assert.deepEqual(result.data.pulls[0].status, { state: "running", contexts: [{ context: "job", state: "pending" }] });
  assert.deepEqual(seen, [1, 2, 1, 2, 1].map(page => `?limit=50&page=${page}`));
});

test("a failure inserted after a short first page invalidates the green scan", async () => {
  const first = { statuses: [{ context: "job", status: "success" }] };
  const changed = { statuses: [{ context: "new", status: "failure" }, ...first.statuses] };
  const end = endStatus(pull(1).head.sha);
  const { adapter, seen } = statusFixture([first, end, changed, changed, end, changed]);
  const result = await adapter.run();
  assert.equal(result.data.pulls[0].status.state, "red");
  assert.deepEqual(seen, [1, 2, 1, 1, 2, 1].map(page => `?limit=50&page=${page}`));
});

test("incomplete or unstable status never publishes the green prefix", async () => {
  const changed = { statuses: [{ context: "job", status: "pending" }] };
  for (const pages of [
    [greenPage, endStatus("wrong")], [greenPage, { statuses: [] }], Array(6).fill(greenPage),
    Array(3).fill([greenPage, endStatus(pull(1).head.sha), changed]).flat(),
    ...[{ context: "x".repeat(257), status: "success" }, { context: "job", status: "x".repeat(65) }]
      .map(row => [{ statuses: [row] }, endStatus(pull(1).head.sha), { statuses: [row] }]),
  ]) {
    const { adapter } = statusFixture(pages);
    let result = await adapter.run();
    if (result.data.pending.status) result = await adapter.run();
    assert.equal(result.data.pulls[0].status, null);
    assert.equal(result.data.parts_failed["status:1"].code, "FORMAT");
  }
});

test("a missing end marker stops at twenty pages across normal cycles", async () => {
  const pages = Array.from({ length: 20 }, (_, i) => ({ statuses: [{ context: String(i), status: "success" }] }));
  const { adapter, seen } = statusFixture(pages);
  for (let cycle = 0; cycle < 3; cycle++) {
    const result = await adapter.run();
    assert.ok(result.data.requests <= 16);
    assert.equal(result.data.pulls[0].status, null);
    if (cycle === 2) assert.equal(result.data.parts_failed["status:1"].code, "TOO_LARGE");
  }
  assert.equal(seen.length, 20);
});

describe("Fetch plan and budget (R-52-02, AK-52-01)", () => {
  test("a cycle makes at most 16 requests with at most 4 concurrent; 5 open PRs start together and finish within three cycles", async () => {
    const pulls = [1, 2, 3, 4, 5].map((n) => pull(n));
    const fake = fakeGitea({ pulls, delayMs: 5 });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
    const first = await adapter.run();
    assert.ok(fake.calls.length <= 16, `${fake.calls.length} requests`);
    assert.ok(fake.maxActive() <= 4, `${fake.maxActive()} concurrent`);
    assert.equal(fake.calls.filter((c) => c.path.endsWith("/status")).length, 5);
    assert.equal(first.data.pending.status, 5);
    assert.ok(first.data.pulls.every(p => p.status === null));
    const before = fake.calls.length;
    const result = await adapter.run();
    assert.ok(fake.calls.length - before <= 16);
    assert.ok(fake.maxActive() <= 4);
    assert.equal(fake.calls.filter(c => c.path.endsWith("/status")).length, 10);
    assert.equal(result.data.pending.status, 5);
    assert.ok(result.data.pulls.every(p => p.status === null));
    const second = fake.calls.length;
    const verified = await adapter.run();
    assert.ok(fake.calls.length - second <= 16);
    assert.ok(fake.maxActive() <= 4);
    assert.equal(fake.calls.filter(c => c.path.endsWith("/status")).length, 15);
    assert.equal(verified.data.pulls.every((p) => p.status?.state === "present_green_required_unknown"), true);
  });

  test("more changed PRs than the budget allows: fresh with catching_up and pending reviews, the next cycles fetch the rest", async () => {
    const total = (16 - 9) + FETCH_LIMITS.backlogRequests + 5;
    const pulls = Array.from({ length: total }, (_, i) => pull(i + 1, { state: "closed", merged: true, merge_commit_sha: "c".repeat(40), merged_at: "2026-10-25T10:00:00Z" }));
    const fake = fakeGitea({ pulls });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
    const first = await adapter.run({});
    assert.equal(first.partial, false);
    assert.deepEqual(first.catching_up, { reviews: [total - 5, total] });
    assert.equal(first.data.pending.reviews, 5);
    assert.match(first.notes.join(" "), /reviews: 5 pending/);
    const second = await adapter.run({});
    assert.equal(second.partial, false, second.notes.join(" "));
    assert.equal(second.catching_up, null);
    assert.equal(second.data.pulls.every((p) => Array.isArray(p.reviews)), true);
    const before = fake.calls.length;
    const third = await adapter.run({});
    const calls = fake.calls.slice(before);
    assert.equal(calls.filter((c) => c.path.endsWith("/reviews")).length, 0, "unchanged PRs are not fetched again");
    assert.equal(calls.filter((c) => c.path.endsWith("/files")).length, 7, "file sizes use the slots that are left");
    assert.equal(third.partial, false);
    assert.equal(third.data.pending.files, total - 2 - 7);
  });

  test("a delayed server: the cycle ends at the total time limit and reports what is missing", async () => {
    const limits = { ...FETCH_LIMITS, requestMs: 200, totalMs: 300 };
    const fake = fakeGitea({ routes: { "/tags": { delayMs: 1000 }, "/releases": { delayMs: 1000 } } });
    const started = Date.now();
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.impl, limits }).run({});
    assert.ok(Date.now() - started < 1000);
    assert.equal(result.partial, true);
    assert.equal(result.data.tags, null);
    assert.match(result.notes.join(" "), /tags/);
  });

  test("a response above 2 MiB is discarded", async () => {
    const fake = fakeGitea({ routes: { "/branches/develop": { raw: `{"pad":"${"x".repeat(2 * 1024 * 1024 + 1024)}"}` } } });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    assert.equal(result.data.branches.develop, null);
    assert.equal(result.data.parts_failed.branch_develop.code, "TOO_LARGE");
    assert.match(result.data.parts_failed.branch_develop.message, /2 MiB/);
  });

  test("a list of releases above 8 MiB is discarded", async () => {
    const fake = fakeGitea({ routes: { "/releases": { raw: `[{"body":"${"x".repeat(8 * 1024 * 1024 + 1024)}"}]` } } });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    assert.equal(result.partial, true);
    assert.equal(result.data.releases, null);
    assert.equal(result.data.parts_failed.releases.code, "TOO_LARGE");
    assert.match(result.data.parts_failed.releases.message, /8 MiB/);
  });

  test("a list of pulls of about 3 MiB is accepted", async () => {
    const pulls = [pull(1, { body: "x".repeat(3 * 1024 * 1024) })];
    const fake = fakeGitea({ pulls });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    assert.equal(result.partial, false, result.notes.join(" "));
    assert.deepEqual(result.data.pulls.map((p) => p.number), [1]);
    assert.equal(result.data.parts_failed.pulls, undefined);
  });

  test("a detail answer above 2 MiB is still discarded", async () => {
    const fake = fakeGitea({
      pulls: [pull(1)],
      routes: { "/pulls/1/reviews": { raw: `[{"body":"${"x".repeat(2 * 1024 * 1024 + 1024)}"}]` } },
    });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    assert.equal(result.partial, true);
    assert.equal(result.data.pulls[0].reviews, null);
    assert.equal(result.data.parts_failed["reviews:1"].code, "TOO_LARGE");
    assert.match(result.data.parts_failed["reviews:1"].message, /2 MiB/);
  });

  test("a pulls list above 8 MiB fails without stored pulls, and keeps stored pulls while updating issues, milestones and runs in a later cycle", async () => {
    const nowMs = Date.parse("2026-10-25T12:00:00Z");
    const huge = `[{"body":"${"x".repeat(8 * 1024 * 1024 + 1024)}"}]`;
    const noSaved = createGiteaAdapter({ gitea, fetchImpl: fakeGitea({ routes: { "/pulls": { raw: huge } } }).impl, now: () => nowMs });
    await assert.rejects(noSaved.run({}), (error) => error.code === "TOO_LARGE" && /8 MiB/.test(error.message));

    const issues = [issue(1)];
    const pulls = [pull(10)];
    const routes = {
      "/milestones": { json: [{ id: 1, title: "v1.0.0", state: "open", open_issues: 5, closed_issues: 2 }] },
      "/actions/runs": { json: { workflow_runs: [{ id: 101, name: "ci", status: "completed", conclusion: "success", started_at: "2026-10-25T08:00:00Z" }], total_count: 1 } },
    };
    const fake = fakeGitea({ issues, pulls, routes });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl, now: () => nowMs });
    const first = await adapter.run({});
    assert.equal(first.partial, false, first.notes.join(" "));
    assert.deepEqual(first.data.pulls.map((p) => p.number), [10]);
    assert.deepEqual(first.data.issues.map((i) => i.number), [1]);
    assert.equal(first.data.milestones[0].closed_issues, 2);
    assert.deepEqual(first.data.runs.map((r) => r.id), [101]);

    issues.push(issue(2));
    routes["/pulls"] = { raw: huge };
    routes["/milestones"] = { json: [{ id: 1, title: "v1.0.0", state: "open", open_issues: 3, closed_issues: 4 }] };
    routes["/actions/runs"] = { json: { workflow_runs: [{ id: 102, name: "ci", status: "completed", conclusion: "success", started_at: "2026-10-25T09:00:00Z" }], total_count: 1 } };

    const second = await adapter.run({ previous: first.data });
    assert.equal(second.partial, true);
    assert.equal(second.data.parts_failed.pulls.code, "TOO_LARGE");
    assert.match(second.data.parts_failed.pulls.message, /8 MiB/);
    assert.deepEqual(second.data.pulls.map((p) => p.number), [10]);
    assert.equal(second.data.retained.pulls, 1);
    assert.deepEqual(second.data.issues.map((i) => i.number), [1, 2]);
    assert.equal(second.data.milestones[0].closed_issues, 4);
    assert.deepEqual(second.data.runs.map((r) => r.id), [102]);

    routes["/issues"] = { raw: huge };
    await assert.rejects(adapter.run({ previous: first.data }), (error) => error.code === "TOO_LARGE" && /8 MiB/.test(error.message));
  });
});

describe("Error kinds (R-52-03, AK-52-05)", () => {
  const cases = [
    ["401", { status: 401 }, "PERMISSION"],
    ["403", { status: 403 }, "PERMISSION"],
    ["404", { status: 404 }, "NOT_FOUND"],
    ["429", { status: 429, headers: { "Retry-After": "120" } }, "RATE_LIMIT"],
    ["500", { status: 500 }, "SERVER"],
    ["invalid JSON", { raw: "{not json" }, "FORMAT"],
  ];
  for (const [label, route, code] of cases) {
    test(`issues ${label}: the source fails with ${code}, the error names no token`, async () => {
      const fake = fakeGitea({ routes: { "/issues": route } });
      await assert.rejects(createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({}), (error) => error.code === code && !error.message.includes(TOKEN));
    });
  }

  test("timeout of the issue list fails the source with TIMEOUT", async () => {
    const fake = fakeGitea({ routes: { "/issues": { delayMs: 1000 } } });
    await assert.rejects(createGiteaAdapter({ gitea, fetchImpl: fake.impl, limits: { ...FETCH_LIMITS, requestMs: 100 } }).run({}), (error) => error.code === "TIMEOUT");
  });

  test("a failing secondary endpoint leaves the rest usable and makes the source partial", async () => {
    const fake = fakeGitea({ routes: { "/actions/runs": { status: 404 } } });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    assert.equal(result.partial, true);
    assert.equal(result.data.runs, null);
    assert.equal(result.data.issues.length, 1);
    assert.equal(result.data.parts_failed.runs.code, "NOT_FOUND");
  });

  test("when only /milestones fails across two cycles after a good cycle, issues and pulls stay current with or without retain", async () => {
    for (const keepPrevious of [false, true]) {
      const issues = [issue(1)];
      const pulls = [pull(10, { state: "closed", merged: true, merge_commit_sha: "c".repeat(40), merged_at: "2026-10-25T10:00:00Z" })];
      const routes = {
        "/milestones": { json: [{ id: 3, title: "v3.11.0", state: "open", open_issues: 3, closed_issues: 2 }] },
      };
      const fake = fakeGitea({ issues, pulls, routes });
      const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });

      const first = await adapter.run({});
      assert.equal(first.partial, false, first.notes.join(" "));
      assert.deepEqual(first.data.issues.map((i) => i.number), [1]);
      assert.deepEqual(first.data.pulls.map((p) => p.number), [10]);
      assert.equal(first.data.milestones[0].closed_issues, 2);

      routes["/milestones"] = { status: 500 };
      let previous = first.data;
      for (const [nextIssue, nextPull] of [[2, 11], [3, 12]]) {
        issues.push(issue(nextIssue));
        pulls.push(pull(nextPull, { state: "closed", merged: true, merge_commit_sha: "c".repeat(40), merged_at: "2026-10-25T10:00:00Z" }));
        const result = await adapter.run(keepPrevious ? { previous } : {});
        assert.equal(result.partial, true);
        assert.deepEqual(result.data.issues.map((i) => i.number), issues.map((i) => i.number));
        assert.deepEqual(result.data.pulls.map((p) => p.number), pulls.map((p) => p.number));
        assert.equal(result.data.parts_failed.milestones.code, "SERVER");
        assert.equal(result.data.parts_failed.milestones.message, "Gitea /milestones: HTTP 500");
        if (keepPrevious) {
          assert.equal(result.data.retained.milestones, 1);
          assert.equal(result.data.milestones[0].closed_issues, 2);
        } else {
          assert.equal(result.data.milestones, null);
        }
        previous = result.data;
      }
    }
  });

  test("429 with Retry-After delays the next attempt of the source (at most 300 s)", () => {
    const state = new SourceState("gitea", 30);
    const at = new Date(Date.UTC(2026, 9, 25, 12));
    state.markScheduled(at);
    state.recordFailure(Object.assign(new Error("x"), { code: "RATE_LIMIT", retryAfterS: 120 }), at);
    assert.equal(state.nextAttemptAt(), at.getTime() + 120_000);
    state.recordFailure(Object.assign(new Error("x"), { code: "RATE_LIMIT", retryAfterS: 9999 }), at);
    assert.equal(state.nextAttemptAt(), at.getTime() + 300_000);
  });
});

describe("Token isolation (R-52-01, AK-52-06)", () => {
  test("without MCR_GITEA_TOKEN the source is unavailable and makes no request", async () => {
    const fake = fakeGitea();
    const result = await createGiteaAdapter({ gitea: { ...gitea, unavailableReason: "no read token (MCR_GITEA_TOKEN)" }, fetchImpl: fake.impl }).run({});
    assert.equal(result.unavailable, "no read token (MCR_GITEA_TOKEN)");
    assert.equal(fake.calls.length, 0);
  });

  test("every request carries only the read token, goes only to GITEA_URL, refuses redirects; the result has no token", async () => {
    const fake = fakeGitea({ pulls: [pull(1)] });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    for (const call of fake.calls) {
      assert.equal(call.options.headers.Authorization, `token ${TOKEN}`);
      assert.equal(new URL(call.url).origin, gitea.url);
      assert.equal(call.options.redirect, "error");
      assert.equal(call.options.method ?? "GET", "GET");
    }
    assert.equal(JSON.stringify(result).includes(TOKEN), false);
  });
});

describe("PR state and mapping (R-52-06, AK-52-04)", () => {
  test("closed without merge is closed, merged needs merged: true and the merge SHA", () => {
    assert.equal(normalizePull(pull(1, { state: "closed" })).state, "closed");
    assert.equal(normalizePull(pull(2, { state: "closed", merged: true, merge_commit_sha: "" })).state, "closed");
    const merged = normalizePull(pull(3, { state: "closed", merged: true, merge_commit_sha: "d".repeat(40), merged_at: "2026-10-25T10:00:00Z", merged_by: { login: "dev" } }));
    assert.deepEqual([merged.state, merged.merge_sha, merged.merged_at, merged.merged_by], ["merged", "d".repeat(40), "2026-10-25T10:00:00Z", "dev"]);
  });

  test("Closes/Fixes/Resolves close, Refs only references; the PR body itself is not kept", () => {
    assert.deepEqual(linkedIssues("Closes #4, fixes #5\nRefs #6 and Resolves: #7"), { closes: [4, 5, 7], refs: [6] });
    const normalized = normalizePull(pull(1, { body: "Closes #9\nsecret body text" }));
    assert.equal(JSON.stringify(normalized).includes("secret body text"), false);
  });

  test("reported make check: green, red, skipped with the SHA of the line, otherwise null", () => {
    assert.deepEqual(reportedCheck("- `make check` green at abc1234"), { state: "green", sha: "abc1234" });
    assert.deepEqual(reportedCheck("make check: failed"), { state: "red", sha: null });
    assert.equal(reportedCheck("nothing"), null);
  });
});

describe("Effective review (R-52-07, AK-52-03)", () => {
  const base = { author: "dev", head_sha: "A" };
  const r = (id, state, commit, at, extra = {}) => ({ id, reviewer: "codex-bot", state, commit, at, dismissed: false, stale: false, ...extra });
  test("approve at A, new head B, dismissed, new approve at B, then changes at B", () => {
    assert.equal(effectiveReview({ ...base, reviews: [r(1, "APPROVED", "A", "1")] }).state, "approved");
    assert.equal(effectiveReview({ ...base, head_sha: "B", reviews: [r(1, "APPROVED", "A", "1")] }).state, "invalidated");
    assert.equal(effectiveReview({ ...base, head_sha: "B", reviews: [r(1, "APPROVED", "A", "1", { dismissed: true })] }).state, "none");
    const approvedB = effectiveReview({ ...base, head_sha: "B", reviews: [r(1, "APPROVED", "A", "1"), r(2, "APPROVED", "B", "2")] });
    assert.deepEqual([approvedB.state, approvedB.commit], ["approved", "B"]);
    assert.equal(effectiveReview({ ...base, head_sha: "B", reviews: [r(2, "APPROVED", "B", "2"), r(3, "REQUEST_CHANGES", "B", "3")] }).state, "changes_requested");
  });

  test("the author's own review and comments do not decide; reviews not fetched yet are unknown", () => {
    assert.equal(effectiveReview({ ...base, reviews: [{ ...r(1, "APPROVED", "A", "1"), reviewer: "dev" }] }).state, "none");
    assert.equal(effectiveReview({ ...base, reviews: [r(1, "COMMENT", "A", "1")] }).state, "commented");
    assert.equal(effectiveReview({ ...base, reviews: null }).state, "unknown");
  });
});

describe("Check status (R-52-08, AK-52-05)", () => {
  test("zero contexts, running, mixed and failed are never green; all success is only present green", () => {
    const of = (...states) => normalizeStatus({ statuses: states.map((status, i) => ({ context: `c${i}`, status })) }).state;
    assert.equal(of(), "no_evidence");
    assert.equal(of("pending", "success"), "running");
    assert.equal(of("success", "failure"), "red");
    assert.equal(of("success", "warning"), "mixed");
    assert.equal(of("success", "skipped"), "present_green_required_unknown");
    assert.equal(of("success", "success"), "present_green_required_unknown");
  });
});

describe("Issues and comments (R-52-04, R-52-05)", () => {
  test("kind by precedence, checklist counted, body not kept", () => {
    assert.equal(normalizeIssue(issue(1, { title: "Release v0.1.0", labels: [{ name: "type:bug" }] })).kind, "release");
    assert.equal(normalizeIssue(issue(2, { labels: [{ name: "type:decision" }, { name: "type:bug" }] })).kind, "decision");
    assert.equal(normalizeIssue(issue(3, { labels: [{ name: "type:bug" }] })).kind, "bug");
    assert.equal(normalizeIssue(issue(4, { title: "[Side package] x" })).kind, "side");
    const feature = normalizeIssue(issue(5, { body: "- [x] one\n- [ ] two\n- [X] three\nhidden text" }));
    assert.deepEqual([feature.kind, feature.checklist], ["feature", { done: 2, total: 3 }]);
    assert.equal(JSON.stringify(feature).includes("hidden text"), false);
    assert.equal(normalizeIssue(issue(6)).checklist, null);
  });

  test("comments keep author, time, flags; approval neither negated nor conditional", () => {
    const approvers = new Set(["bassix"]);
    const c = (body, login = "bassix") => normalizeComment({ id: 1, body, user: { login }, created_at: "2026-10-25T10:00:00Z" }, approvers);
    assert.equal(c("Approved abc1234").approval, "abc1234");
    assert.equal(c("No approval abc1234").approval, null);
    assert.equal(c("Approval after fix abc1234").approval, null);
    assert.equal(c("Approval").approval, null);
    assert.equal(c("Approved abc1234", "codex-bot").approver, false);
    assert.equal(c("Decision: option B").decision, true);
    assert.equal(JSON.stringify(c("Decision: option B with private words")).includes("private words"), false);
    assert.equal(normalizeComment({ id: 2, body: "x", user: { login: "bassix" } }, new Set()).approver, null);
  });

  test("titles with markup stay plain strings (rendered as text in the UI)", () => {
    const evil = normalizeIssue(issue(7, { title: '<script>alert(1)</script><img src=x onerror=alert(1)>', labels: [{ name: "javascript:alert(1)" }] }));
    assert.equal(evil.title, '<script>alert(1)</script><img src=x onerror=alert(1)>');
    assert.deepEqual(evil.labels, ["javascript:alert(1)"]);
  });

  test("description reduction keeps normalized issue and pull request deeply equal without storing body", () => {
    const body = [
      "Story points: 5",
      "- [x] done item",
      "- [ ] open item",
      "Closes #1",
      "Refs #2",
      "- `make check` green at abc1234",
      "long description text that must not stay in the list cache",
    ].join("\n");
    const rawIssue = issue(42, {
      title: "Fix milestone cache",
      state: "closed",
      state_reason: "completed",
      labels: [{ id: 1, name: "type:bug", color: "d73a4a", description: "Bug", url: "https://git.example.test/labels/1" }],
      milestone: { id: 7, title: "v1.0.0", description: "Long milestone description", state: "open" },
      user: { id: 9, login: "po", email: "po@example.test", avatar_url: "https://git.example.test/a.png" },
      assignee: { id: 10, login: "dev" },
      assignees: [{ id: 10, login: "dev" }],
      repository: { id: 1, full_name: "bassix/basic", description: "Repo metadata" },
      closed_at: "2026-10-25T08:00:00Z",
      comments: 3,
      body,
    });
    const rawPull = pull(43, {
      state: "closed",
      merged: true,
      merge_commit_sha: "a".repeat(40),
      merged_at: "2026-10-25T10:00:00Z",
      merged_by: { id: 11, login: "reviewer", email: "r@example.test" },
      head: { sha: "b".repeat(40), ref: "feature/42-cache", repo: { id: 1, full_name: "bassix/basic" } },
      base: { ref: "develop", repo: { id: 1, full_name: "bassix/basic" } },
      additions: 12,
      deletions: 4,
      body,
    });

    const reducedIssue = compactIssue(rawIssue);
    const reducedPull = compactPull(rawPull);
    assert.equal("body" in reducedIssue, false);
    assert.equal("body" in reducedPull, false);
    assert.equal("repository" in reducedIssue, false);
    assert.equal("assignees" in reducedIssue, false);
    assert.deepEqual(reducedIssue.facts, bodyFacts(rawIssue));
    assert.deepEqual(reducedPull.facts, bodyFacts(rawPull));
    assert.deepEqual(normalizeIssue(reducedIssue), normalizeIssue(rawIssue));
    assert.deepEqual(normalizePull(reducedPull), normalizePull(rawPull));
    assert.deepEqual(normalizeIssue(reducedIssue).story_point_values, [5]);
    assert.deepEqual(normalizeIssue(reducedIssue).checklist, { done: 1, total: 2 });
    assert.deepEqual(normalizePull(reducedPull).closes, [1]);
    assert.deepEqual(normalizePull(reducedPull).refs, [2]);
    assert.deepEqual(normalizePull(reducedPull).checklist, { done: 1, total: 2 });
    assert.deepEqual(normalizePull(reducedPull).reported_check, { state: "green", sha: "abc1234" });
  });
});

describe("Findings of the independent review (2026-10-25)", () => {
  test("M2: with 8 open PRs reviews still get budget, and four cycles cover all 26 status and review requests", async () => {
    const pulls = Array.from({ length: 8 }, (_, i) => pull(i + 1));
    // Three heads have no checks yet. Five need the end marker and a first page check.
    const routes = Object.fromEntries(pulls.slice(0, 3).map(({ head }) => [`/commits/${head.sha}/status`, { json: endStatus(head.sha) }]));
    const fake = fakeGitea({ pulls, routes });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
    const first = await adapter.run({});
    assert.ok(first.data.pulls.some((p) => Array.isArray(p.reviews)), "some reviews in the first cycle");
    await adapter.run({});
    const third = await adapter.run({});
    assert.equal(third.partial, false, third.notes.join(" "));
    assert.equal(third.data.pulls.filter(p => p.status?.state === "no_evidence").length, 3);
    assert.ok(third.data.pending.status > 0);
    const fourth = await adapter.run({});
    assert.equal(fourth.partial, false, fourth.notes.join(" "));
    assert.equal(fourth.data.pulls.every((p) => Array.isArray(p.reviews) && p.status), true);
    assert.equal(fake.calls.filter(c => c.path.endsWith("/status") || c.path.endsWith("/reviews")).length, 26);
  });

  test("M2: after a restart the stored state seeds reviews and status; unchanged PRs are not fetched again", async () => {
    const pulls = [pull(1), pull(2)];
    const before = createGiteaAdapter({ gitea, fetchImpl: fakeGitea({ pulls }).impl });
    await before.run({});
    const stored = (await before.run({})).data;
    const fake = fakeGitea({ pulls });
    const restarted = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({ previous: stored });
    assert.equal(fake.calls.filter((c) => c.path.endsWith("/reviews") || c.path.endsWith("/status")).length, 0);
    assert.equal(restarted.data.pulls.every((p) => Array.isArray(p.reviews) && p.status), true);
  });

  test("m5: a null element in a Gitea list neither crashes nor stops the cycle", async () => {
    const fake = fakeGitea({ issues: [null, issue(1, { labels: [{ name: "type:decision" }] })], pulls: [null, pull(1)] });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    assert.deepEqual([result.data.issues.length, result.data.pulls.length], [1, 1]);
  });

  test("m7: without a submission time the review ID decides the order", () => {
    const base = { author: "dev", head_sha: "A" };
    const reviews = [{ id: 1, reviewer: "r", state: "REQUEST_CHANGES", commit: "A", at: null, dismissed: false, stale: false }, { id: 2, reviewer: "r", state: "APPROVED", commit: "A", at: "2026-10-25T10:00:00Z", dismissed: false, stale: false }];
    assert.equal(effectiveReview({ ...base, reviews }).state, "approved");
  });

  test("m8, m9: negated decisions and dates are not taken; uppercase SHAs are normalised", () => {
    const approvers = new Set(["bassix"]);
    const c = (body) => normalizeComment({ id: 1, body, user: { login: "bassix" } }, approvers);
    assert.equal(c("No decision yet, still open").decision, false);
    assert.equal(c("Not decided").decision, false);
    assert.equal(c("Decision: option B").decision, true);
    assert.equal(c("Approved ABC1234").approval, "abc1234");
    assert.deepEqual(reportedCheck("make check green at 20261025"), { state: "green", sha: null });
  });
});

describe("PR file sizes (K-64, issue #46)", () => {
  test("tests and docs are separated from product code; only counters leave the adapter", () => {
    assert.deepEqual(["mcr/server/http.mjs", "mcr/server/test/http.test.mjs", "frontend/src/app.spec.ts", "bin/tests/lib.sh", "mcr/README.md", "plan/README.md", "fixtures/demo/x.json"].map(fileKind), ["product", "tests", "tests", "tests", "docs", "docs", "tests"]);
    const size = normalizeFiles([{ filename: "a.mjs", additions: 10, deletions: 2 }, { filename: "test/a.test.mjs", additions: 30, deletions: 0 }, { filename: "README.md", additions: 4, deletions: 1 }], 50);
    assert.deepEqual(size, { product: { added: 10, removed: 2 }, tests: { added: 30, removed: 0 }, docs: { added: 4, removed: 1 }, files: 3, complete: true });
    assert.equal(JSON.stringify(size).includes("a.mjs"), false);
    assert.equal(normalizeFiles(Array.from({ length: 50 }, () => ({ filename: "x.mjs", additions: 1, deletions: 0 })), 50).complete, false, "a full first page may have more files");
  });

  test("an unusable answer is unknown, never zero lines; missing counters make the size incomplete", () => {
    assert.equal(normalizeFiles({ files: [] }, 50), null);
    assert.equal(normalizeFiles(null, 50), null);
    assert.equal(normalizeFiles([{ filename: "app.mjs" }], 50).complete, false);
    assert.equal(normalizeFiles([null, { filename: "a.mjs", additions: 1, deletions: 0 }], 50).complete, false);
  });

  test("an object answer is a format error of that PR, no size is stored", async () => {
    const fake = fakeGitea({ pulls: [pull(1)], routes: { "/pulls/1/files": { json: { files: [] } } } });
    const result = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    assert.equal(result.data.pulls[0].size, null);
    assert.equal(result.data.parts_failed["files:1"].code, "FORMAT");
  });

  test("a stale size from before a restart is not seeded: it is fetched again", async () => {
    const files = [{ filename: "a.mjs", additions: 5, deletions: 1 }];
    const fake = fakeGitea({ pulls: [pull(1)], routes: { "/pulls/1/files": { json: files } } });
    const first = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    const previous = { ...first.data, pulls: first.data.pulls.map((p) => ({ ...p, size_current: false })) };
    const before = fake.calls.length;
    const again = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({ previous });
    assert.equal(fake.calls.slice(before).filter((c) => c.path.endsWith("/files")).length, 1);
    assert.equal(again.data.pulls[0].size_current, true);
  });

  test("sizes are fetched once per PR change and survive a restart through the previous state", async () => {
    const files = [{ filename: "a.mjs", additions: 5, deletions: 1 }];
    const fake = fakeGitea({ pulls: [pull(1)], routes: { "/pulls/1/files": { json: files } } });
    const first = await createGiteaAdapter({ gitea, fetchImpl: fake.impl }).run({});
    assert.deepEqual([first.data.pulls[0].size.product, first.data.pulls[0].size_current], [{ added: 5, removed: 1 }, true]);
    const restarted = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
    const before = fake.calls.length;
    const again = await restarted.run({ previous: first.data });
    assert.equal(fake.calls.slice(before).filter((c) => c.path.endsWith("/files")).length, 0);
    assert.deepEqual(again.data.pulls[0].size.product, { added: 5, removed: 1 });
  });
});

describe("Failed PR details (issue #1832)", () => {
  const backoff = 15 * 60 * 1000;
  const start = Date.UTC(2026, 10, 26, 12);
  const pathFor = (kind, pr) => kind === "status" ? `/commits/${pr.head.sha}/status` : `/pulls/${pr.number}/${kind}`;
  const assertUnknown = (kind, pr) => {
    if (kind === "files") assert.deepEqual([pr.size, pr.size_current], [null, false]);
    if (kind === "reviews") assert.deepEqual([pr.reviews, pr.reviews_current], [null, false]);
    if (kind === "status") assert.equal(pr.status, null);
  };

  for (const kind of ["files", "reviews"]) {
    test(`closed PR: failed ${kind} are requested once, including after restart, until updated_at changes`, async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: start });
      const pr = pull(184, { state: "closed" });
      const path = pathFor(kind, pr);
      const routes = { [path]: { status: 500, body: "private response body must not be stored" } };
      const fake = fakeGitea({ pulls: [pr], routes });
      let adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
      let result = await adapter.run();
      assertUnknown(kind, result.data.pulls[0]);
      assert.equal(result.data.parts_failed[`${kind}:184`].code, "SERVER");
      assert.equal(result.notes.filter(note => note.includes(path)).length, 1);
      assert.equal(JSON.stringify(result).includes("private response body"), false);
      for (const elapsed of [60000, backoff, 86400000]) {
        t.mock.timers.setTime(start + elapsed);
        result = await adapter.run();
        assert.equal(result.partial, false);
        assert.deepEqual(result.notes, []);
        assert.deepEqual(result.data.parts_failed, {});
        assertUnknown(kind, result.data.pulls[0]);
      }
      adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
      result = await adapter.run({ previous: JSON.parse(JSON.stringify(result.data)) });
      assert.equal(result.partial, false);
      assert.equal(fake.calls.filter(call => call.path === path).length, 1);
      delete routes[path];
      pr.updated_at = "2026-11-26T12:01:00Z";
      result = await adapter.run();
      assert.equal(fake.calls.filter(call => call.path === path).length, 2);
      assert.equal(result.data.pulls[0].detail_failures, undefined, "success replaces the negative entry");
      assert.equal(kind === "files" ? result.data.pulls[0].size_current : result.data.pulls[0].reviews_current, true);
      await adapter.run();
      assert.equal(fake.calls.filter(call => call.path === path).length, 2);
    });
  }

  for (const kind of ["files", "reviews", "status"]) {
    test(`open PR: failed ${kind} back off for 15 minutes, refresh on change and recover`, async (t) => {
      t.mock.timers.enable({ apis: ["Date"], now: start });
      const pr = pull(1);
      const path = pathFor(kind, pr);
      const routes = { [path]: { status: 500 } };
      const fake = fakeGitea({ pulls: [pr], routes });
      let adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
      let result = await adapter.run();
      assertUnknown(kind, result.data.pulls[0]);
      for (const elapsed of [60000, backoff - 1]) {
        t.mock.timers.setTime(start + elapsed);
        result = await adapter.run();
        assert.equal(result.partial, false);
        assertUnknown(kind, result.data.pulls[0]);
      }
      adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
      result = await adapter.run({ previous: JSON.parse(JSON.stringify(result.data)) });
      assert.equal(fake.calls.filter(call => call.path === path).length, 1);
      t.mock.timers.setTime(start + backoff);
      result = await adapter.run();
      assert.equal(fake.calls.filter(call => call.path === path).length, 2);
      assertUnknown(kind, result.data.pulls[0]);
      pr.updated_at = "2026-11-26T12:01:00Z";
      result = await adapter.run();
      assert.equal(fake.calls.filter(call => call.path === path).length, 3, "a revision change bypasses the back-off");
      delete routes[path];
      if (kind === "files") routes[path] = { json: [{ filename: "private-filename-canary.mjs", additions: 7, deletions: 2 }] };
      t.mock.timers.setTime(start + 2 * backoff);
      result = await adapter.run();
      assert.equal(fake.calls.filter(call => call.path === path).length, kind === "status" ? 6 : 4);
      assert.equal(result.data.pulls[0].detail_failures, undefined);
      assert.equal(result.partial, false);
      if (kind === "files") {
        assert.deepEqual(result.data.pulls[0].size.product, { added: 7, removed: 2 });
        assert.equal(result.data.pulls[0].size_current, true);
      }
      if (kind === "reviews") assert.deepEqual([result.data.pulls[0].reviews, result.data.pulls[0].reviews_current], [[], true]);
      if (kind === "status") assert.equal(result.data.pulls[0].status.state, "present_green_required_unknown");
      assert.equal(JSON.stringify(result).includes("private-filename-canary"), false);
      await adapter.run();
      assert.equal(fake.calls.filter(call => call.path === path).length, kind === "status" ? 6 : 4, "the successful cache replaces the failure");
    });
  }

  test("a failed refresh discards an older size and a new head bypasses a failed status", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: start });
    const pr = pull(1);
    const filesPath = pathFor("files", pr), statusPath = pathFor("status", pr);
    const routes = { [filesPath]: { json: [{ filename: "canary.mjs", additions: 10, deletions: 1 }] } };
    const fake = fakeGitea({ pulls: [pr], routes });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
    assert.equal((await adapter.run()).data.pulls[0].size.product.added, 10);
    pr.updated_at = "2026-11-26T12:01:00Z";
    routes[filesPath] = { status: 500 };
    routes[statusPath] = { status: 500 };
    let result = await adapter.run();
    assertUnknown("files", result.data.pulls[0]);
    assertUnknown("status", result.data.pulls[0]);
    pr.head = { ...pr.head, sha: "new-head" };
    result = await adapter.run();
    assert.equal(result.data.pulls[0].status.state, "present_green_required_unknown");
    assert.equal(fake.calls.filter(call => call.path === statusPath).length, 4);
    assertUnknown("files", result.data.pulls[0]);
  });

  test("PRs sharing a head keep independent status failure back-offs", async (t) => {
    t.mock.timers.enable({ apis: ["Date"], now: start });
    const pulls = [pull(1), pull(2)];
    pulls[1].head = pulls[0].head;
    const path = pathFor("status", pulls[0]);
    const fake = fakeGitea({ pulls, routes: { [path]: { status: 500 } } });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
    await adapter.run();
    t.mock.timers.setTime(start + 60000);
    const result = await adapter.run();
    assert.equal(fake.calls.filter(call => call.path === path).length, 2);
    assert.equal(result.partial, false);
    result.data.pulls.forEach(pr => assertUnknown("status", pr));
    pulls[0].updated_at = "2026-11-26T12:01:00Z";
    await adapter.run();
    assert.equal(fake.calls.filter(call => call.path === path).length, 3, "only the changed PR retries");
  });
});

describe("Scheduling of details (R-52-02, issue #46)", () => {
  const items = (kind, n) => Array.from({ length: n }, (_, i) => ({ key: `${kind}:${i}` }));
  test("status first with two slots kept for reviews and one for comments; files only with what is left", () => {
    const { queued, pending } = scheduleDetails({ status: items("status", 6), reviews: items("reviews", 3), comments: items("comments", 2), files: items("files", 4) }, 7);
    assert.deepEqual(queued.map((d) => d.key), ["status:0", "status:1", "status:2", "status:3", "status:4", "reviews:0", "comments:0"]);
    assert.deepEqual(pending, { status: 1, reviews: 2, comments: 1, files: 4 });
  });
  test("without other work the file sizes use the whole rest; the input lists stay unchanged", () => {
    const due = { status: [], reviews: [], comments: [], files: items("files", 3) };
    const { queued, pending } = scheduleDetails(due, 7);
    assert.deepEqual([queued.length, pending.files, due.files.length], [3, 0, 3]);
  });
});

describe("Backlog catch-up", () => {
  // Paged fake Gitea API with microtask yields so concurrency overlaps without real-time waiting.
  function pagedGitea({ pulls = [], issues = [issue(1)], routes = {}, onRequest = null } = {}) {
    const calls = [];
    let active = 0;
    let maxActive = 0;
    const impl = async (url) => {
      const parsed = new URL(url);
      const path = parsed.pathname.replace("/api/v1/repos/bassix/basic", "").replace("/api/v1", "");
      const page = Number(parsed.searchParams.get("page") ?? 1);
      const limit = Number(parsed.searchParams.get("limit") ?? FETCH_LIMITS.page);
      calls.push({ path, page });
      active += 1;
      maxActive = Math.max(maxActive, active);
      try {
        await Promise.resolve();
        onRequest?.({ path, page });
        const route = Object.entries(routes).find(([prefix]) => path.startsWith(prefix))?.[1];
        if (route?.status) return new Response(route.body ?? "{}", { status: route.status, headers: route.headers });
        if (route?.json !== undefined) return Response.json(route.json);
        if (path === "/pulls") {
          const items = pulls.slice((page - 1) * limit, page * limit);
          const headers = { "x-total-count": String(pulls.length) };
          if (page * limit < pulls.length) headers.link = `<${parsed.origin}${parsed.pathname}?page=${page + 1}>; rel="next"`;
          return Response.json(items, { headers });
        }
        if (path === "/issues") {
          const items = issues.slice((page - 1) * limit, page * limit);
          const headers = { "x-total-count": String(issues.length) };
          if (page * limit < issues.length) headers.link = `<${parsed.origin}${parsed.pathname}?page=${page + 1}>; rel="next"`;
          return Response.json(items, { headers });
        }
        if (path === "/version") return Response.json({ version: "1.24.0" });
        if (path.startsWith("/branches/")) return Response.json({ name: "main", commit: { id: "m".repeat(40), timestamp: "2026-10-25T08:00:00Z" } });
        if (path === "/actions/runs") return Response.json({ workflow_runs: [], total_count: 0 });
        if (path.endsWith("/status")) return successfulStatus(url, path);
        if (path.endsWith("/reviews")) return Response.json([]);
        if (path.endsWith("/comments")) return Response.json([]);
        return Response.json([]);
      } finally {
        active -= 1;
      }
    };
    return { impl, calls, maxActive: () => maxActive };
  }

  test("1,300 closed pull requests finish within 60 cycles, at most 40 requests per cycle and 4 concurrent", async () => {
    const pulls = Array.from({ length: 1300 }, (_, i) => pull(1300 - i, {
      state: "closed", merged: true, merge_commit_sha: "c".repeat(40), merged_at: "2026-10-25T10:00:00Z",
    }));
    const fake = pagedGitea({ pulls });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
    let cycles = 0;
    let last;
    for (let i = 0; i < 60; i += 1) {
      const before = fake.calls.length;
      last = await adapter.run({});
      cycles += 1;
      const inCycle = fake.calls.length - before;
      assert.ok(inCycle <= FETCH_LIMITS.requests + FETCH_LIMITS.backlogRequests, `cycle ${cycles}: ${inCycle} requests`);
      assert.equal(last.partial, false, `cycle ${cycles}: ${last.notes.join(" ")}`);
      if (last.catching_up === null) break;
    }
    assert.ok(cycles <= 60, `finished in ${cycles} cycles`);
    assert.equal(last.catching_up, null);
    assert.equal(last.data.pulls.length, 1300);
    assert.equal(last.data.pulls.every((p) => Array.isArray(p.reviews) && p.reviews_current), true);
    assert.ok(fake.maxActive() <= FETCH_LIMITS.concurrency, `${fake.maxActive()} concurrent`);
    const reviewOrder = fake.calls.filter((c) => c.path.endsWith("/reviews")).map((c) => Number(c.path.split("/")[2]));
    assert.equal(reviewOrder[0], 1300, "newest PR reviews are fetched first");
    assert.ok(reviewOrder.indexOf(1300) < reviewOrder.indexOf(1));
  });

  test("a failed request stops the backlog budget for five cycles, then resumes", async () => {
    const pulls = Array.from({ length: 100 }, (_, i) => pull(100 - i, {
      state: "closed", merged: true, merge_commit_sha: "c".repeat(40), merged_at: "2026-10-25T10:00:00Z",
    }));
    const routes = { "/tags": { status: 500 } };
    const fake = pagedGitea({ pulls, routes });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });

    const beforeFail = fake.calls.length;
    const failed = await adapter.run({});
    assert.ok(fake.calls.length - beforeFail <= FETCH_LIMITS.requests, "no backlog request in a failing cycle");
    assert.equal(failed.partial, true);

    delete routes["/tags"];
    for (let pause = 1; pause <= FETCH_LIMITS.backlogPauseCycles; pause += 1) {
      const before = fake.calls.length;
      await adapter.run({});
      assert.ok(fake.calls.length - before <= FETCH_LIMITS.requests, `paused cycle ${pause} must stay within normal budget`);
    }

    const beforeResume = fake.calls.length;
    await adapter.run({});
    const resumedCalls = fake.calls.length - beforeResume;
    assert.ok(resumedCalls > FETCH_LIMITS.requests && resumedCalls <= FETCH_LIMITS.requests + FETCH_LIMITS.backlogRequests, `resumed with ${resumedCalls} requests`);
  });

  test("a slow request stops the backlog budget for five cycles without making the source partial", async () => {
    const pulls = Array.from({ length: 100 }, (_, i) => pull(100 - i, {
      state: "closed", merged: true, merge_commit_sha: "c".repeat(40), merged_at: "2026-10-25T10:00:00Z",
    }));
    let clockMs = Date.UTC(2026, 10, 25, 12, 0, 0);
    let slowMilestones = true;
    const fake = pagedGitea({
      pulls,
      onRequest: ({ path }) => {
        clockMs += slowMilestones && path === "/milestones" ? FETCH_LIMITS.backlogSlowMs + 1 : 1;
      },
    });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl, now: () => clockMs });

    const beforeSlow = fake.calls.length;
    const slowResult = await adapter.run({});
    assert.ok(fake.calls.length - beforeSlow <= FETCH_LIMITS.requests, "no backlog request in a slow cycle");
    assert.equal(slowResult.partial, false, "slowness alone is not a fault");
    assert.ok(slowResult.catching_up?.reviews, "backlog progress is still reported");

    slowMilestones = false;
    for (let pause = 1; pause <= FETCH_LIMITS.backlogPauseCycles; pause += 1) {
      const before = fake.calls.length;
      await adapter.run({});
      assert.ok(fake.calls.length - before <= FETCH_LIMITS.requests, `paused cycle ${pause} must stay within normal budget`);
    }

    const beforeResume = fake.calls.length;
    await adapter.run({});
    const resumedCalls = fake.calls.length - beforeResume;
    assert.ok(resumedCalls > FETCH_LIMITS.requests && resumedCalls <= FETCH_LIMITS.requests + FETCH_LIMITS.backlogRequests, `resumed with ${resumedCalls} requests`);
  });

  test("backlog without failure is fresh with catching_up, metrics stay incomplete, and a failed part is still partial", async (t) => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-gitea-catching-up-"));
    let store;
    t.after(() => {
      try { store?.close(); } finally { rmSync(dir, { recursive: true, force: true }); }
    });
    const now = new Date("2026-10-25T12:00:00Z");
    const pulls = Array.from({ length: 50 }, (_, i) => pull(50 - i, {
      state: "closed", merged: true, merge_commit_sha: "c".repeat(40), merged_at: "2026-10-25T10:00:00Z",
    }));
    const routes = {};
    const fake = pagedGitea({ pulls, routes });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl, now: () => now.getTime() });
    store = new SnapshotStore(dir);
    store.load();
    const collector = new Collector({ adapters: [adapter], store, intervalS: 30, clock: () => now });
    await collector.runCycle("start");

    const view = collector.view();
    const giteaFreshness = view.freshness.sources.find((s) => s.id === "gitea");
    assert.equal(giteaFreshness.status, "fresh");
    assert.deepEqual(giteaFreshness.catching_up, { reviews: [31, 50] });
    assert.deepEqual(entrySummary(view).freshness.sources.find((s) => s.id === "gitea").catching_up, { reviews: [31, 50] });

    const metrics = view.snapshot.metrics;
    assert.match(metrics["K-22"].incomplete, /catching up/);
    assert.match(metrics["K-40"].incomplete, /catching up/);
    assert.match(metrics["K-64"].incomplete, /catching up/);
    assert.match(metrics["K-08"].incomplete, /catching up/);

    // A legacy milestone without Gitea counters must still withhold a percentage while catching up.
    const legacy = buildMetrics(
      {
        plan: { sprints: [{ number: 1, goal: "Check", documents: [] }] },
        gitea: {
          issues: [{ number: 1, title: "I1", state: "closed", kind: "feature", labels: [], milestone: { id: 1, title: "sprint-01" }, checklist: null, comment_count: 0, created_at: "2026-10-25T08:00:00Z", closed_at: "2026-10-25T09:00:00Z" }],
          pulls: [],
          milestones: [{ id: 1, title: "sprint-01", state: "open", open_issues: null, closed_issues: null, due_on: null, closed_at: null }],
          branches: {},
        },
        ailog: { events: [], quality: {} },
      },
      [{ id: "gitea", status: "fresh", catching_up: { reviews: [304, 1357] } }],
      now,
    );
    assert.equal(legacy["K-05"].value[0].percent, null);
    assert.match(legacy["K-05"].value[0].percent_reason, /incomplete/);
    assert.match(legacy["K-25"].incomplete, /catching up/);

    assert.equal(sourceStateLabel({ id: "gitea", status: "fresh", catching_up: { reviews: [304, 1357] } }), "catching up 304 of 1357 reviews");
    assert.match(sourceText(giteaFreshness, now.getTime()), /Gitea · catching up 31 of 50 reviews ·/);

    // A failed endpoint still makes the source partial and never hides behind catching up.
    routes["/actions/runs"] = { status: 500 };
    const failedAdapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl, now: () => now.getTime() });
    const failed = await failedAdapter.run({});
    assert.equal(failed.partial, true);
    assert.equal(sourceStateLabel({ id: "gitea", status: "partial", catching_up: { reviews: [304, 1357] } }), "partial");
  });

  test("open pull requests keep refreshing at their normal cadence while a backlog drains and never use backlog slots", async (t) => {
    let clockMs = Date.UTC(2026, 10, 25, 12, 0, 0);
    t.mock.timers.enable({ apis: ["Date"], now: clockMs });
    const openPulls = [pull(901), pull(902)];
    const closedPulls = Array.from({ length: 200 }, (_, i) => pull(200 - i, {
      state: "closed", merged: true, merge_commit_sha: "c".repeat(40), merged_at: "2026-10-25T10:00:00Z",
    }));
    const fake = pagedGitea({ pulls: [...openPulls, ...closedPulls] });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl, now: () => clockMs });
    const isOpenCall = (call) => call.path.endsWith("/status") || call.path === "/pulls/901/reviews" || call.path === "/pulls/902/reviews";

    const runStep = async () => {
      const before = fake.calls.length;
      const result = await adapter.run({});
      const cycleCalls = fake.calls.slice(before);
      assert.equal(cycleCalls.slice(FETCH_LIMITS.requests).some(isOpenCall), false, "open PR must never take a backlog slot");
      return { result, cycleCalls };
    };

    // Cycle 1 (t = 0): warm-up loads all pull pages, normal slots refresh open PRs (902 newest), backlog drains closed PRs.
    const c1 = await runStep();
    assert.equal(c1.cycleCalls.filter((c) => c.path.endsWith("/status")).length, 2);
    assert.equal(c1.cycleCalls.filter((c) => c.path === "/pulls/902/reviews").length, 1);
    assert.ok(c1.result.catching_up?.reviews);

    // Cycle 2 (t = +30 s): both open head statuses refresh; PR 901 review completes; backlog still drains.
    clockMs += 30_000;
    t.mock.timers.setTime(clockMs);
    const c2 = await runStep();
    assert.equal(c2.cycleCalls.filter((c) => c.path.endsWith("/status")).length, 2);
    assert.equal(c2.cycleCalls.filter((c) => c.path === "/pulls/901/reviews").length, 1);
    assert.ok(c2.result.catching_up?.reviews);

    // Cycle 3 (t = +60 s): both open head statuses and PR 902 reviews refresh on schedule while backlog remains.
    clockMs += 30_000;
    t.mock.timers.setTime(clockMs);
    const c3 = await runStep();
    assert.equal(c3.cycleCalls.filter((c) => c.path.endsWith("/status")).length, 2);
    assert.equal(c3.cycleCalls.filter((c) => c.path === "/pulls/902/reviews").length, 1);
    assert.ok(c3.result.catching_up?.reviews);

    // Cycle 4 (t = +90 s): both open head statuses and PR 901 reviews refresh on schedule while backlog remains.
    clockMs += 30_000;
    t.mock.timers.setTime(clockMs);
    const c4 = await runStep();
    assert.equal(c4.cycleCalls.filter((c) => c.path.endsWith("/status")).length, 2);
    assert.equal(c4.cycleCalls.filter((c) => c.path === "/pulls/901/reviews").length, 1);
    assert.ok(c4.result.catching_up?.reviews);
  });

  test("40 pages of 50 pull requests with 20 KB descriptions load completely over several cycles without TOO_LARGE", async () => {
    const pad = "x".repeat(20 * 1024);
    const pulls = Array.from({ length: 40 * 50 }, (_, i) => {
      const n = 2000 - i;
      return pull(n, {
        state: "closed",
        merged: true,
        merge_commit_sha: "c".repeat(40),
        merged_at: "2026-10-25T10:00:00Z",
        body: `Closes #${n}\n- [x] done\nmake check green at abc1234\n${pad}`,
      });
    });
    const fake = pagedGitea({ pulls });
    const adapter = createGiteaAdapter({ gitea, fetchImpl: fake.impl });
    let cycles = 0;
    let last;
    for (let i = 0; i < 25; i += 1) {
      last = await adapter.run({});
      cycles += 1;
      assert.equal(last.partial, false, `cycle ${cycles}: ${last.notes.join(" ")}`);
      assert.equal(last.data.parts_failed.pulls, undefined);
      if (!last.data.truncated.includes("pulls") && last.data.pulls.length === 2000) break;
    }
    assert.ok(cycles > 1, `loaded in ${cycles} cycle(s)`);
    assert.equal(last.data.truncated.includes("pulls"), false);
    assert.equal(last.data.pulls.length, 2000);
    assert.equal(last.data.pulls[0].number, 2000);
    assert.deepEqual(last.data.pulls[0].closes, [2000]);
    assert.equal(last.data.pulls.at(-1).number, 1);
    assert.deepEqual(last.data.pulls.at(-1).closes, [1]);
    assert.deepEqual(last.data.pulls.at(-1).checklist, { done: 1, total: 1 });
    assert.deepEqual(last.data.pulls.at(-1).reported_check, { state: "green", sha: "abc1234" });
  });
});
