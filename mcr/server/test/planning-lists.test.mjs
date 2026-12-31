import { test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { ListReadModel } from "../list-read-model.mjs";
import { reportedCheck } from "../metrics/gitea.mjs";
import { planningRecords } from "../../frontend/scripts/lib/planning-records.js";

const at = "2026-11-08T01:00:00Z";
function snapshot() {
  return { revision: 1, published_at: at, sources: ["gitea", "plan", "ailog"].map(id => ({ id, status: "fresh" })),
    metrics: { "K-03": { value: { releases: [{ release: "v1.6.0", after_sprint: 17 }] } }, "K-05": { value: [{ number: "v1.1.0", label: "v1.1.0", planned_state: "active", goal: "Media", source: "Plan and Gitea", milestone: { title: "v1.1.0", state: "open" }, percent: 25, closed: 5, open: 15, closed_with_merged_pr: null, issues_listed_complete: false, sprint_label: "sprint:1", backlog: ["35-media.md"], conflict: null }] } },
    objects: { plan: { changelog: [{ release: "v0.3.3", date: "2026-10-30" }] }, log_events: [], gitea: {
      issues: Array.from({ length: 75 }, (_, i) => ({ number: i + 1, state: i % 2 ? "open" : "closed", title: `Issue ${i + 1}`, labels: ["type:feature", i < 50 ? "sprint:1" : "sprint:2"], milestone: { title: "v1.1.0" }, updated_at: at, password: "PRIVATE-BODY-CANARY", body: "PRIVATE-BODY-CANARY" })),
      pulls: [], milestones: [{ id: 1, title: "v1.1.0", state: "open", open_issues: 20, closed_issues: 5 }],
      releases: [{ tag: "v0.1.0", published_at: at, draft: false }, { tag: "v0.3.3", published_at: at, prerelease: false }],
      tags: ["v1.6.0", "v0.3.10", "v0.3.3", "v0.1.0"].map(name => ({ name, sha: "a".repeat(40) })),
      runs: Array.from({ length: 80 }, (_, i) => ({ id: 100 + i, title: `Workflow run ${i}`, status: "completed", conclusion: i % 2 ? "success" : "failure", workflow: "ci.yml", head_sha: "b".repeat(40), branch: "develop", started_at: at, body: "PRIVATE-BODY-CANARY" })),
      truncated: [], parts_failed: {},
    } } };
}
async function setup(t, source = snapshot()) {
  const db = new DatabaseSync(":memory:");
  const model = new ListReadModel({ db, checkLayout() {} });
  t.after(() => { model.close(); db.close(); });
  await model.offer(source);
  return (kind, query = "") => model.query(kind, new URLSearchParams(query));
}

test("all planning lists are queried in SQLite, filtered before pages and semantically ordered", async t => {
  const query = await setup(t);
  const issues = query("issues", "state=open&milestone=v1.1.0&label=sprint%3A1&size=10&page=2&sort=number&direction=asc");
  assert.equal(issues.matching, 25);
  assert.equal(issues.total, 75);
  assert.deepEqual(issues.items.map(item => item.number), [22,24,26,28,30,32,34,36,38,40]);
  assert.equal(query("issues", "label=%27%20OR%201%3D1").matching, 0);
  assert.equal(query("issues", "q=%2375").items[0].number, 75);
  assert.deepEqual(query("releases", "sort=version&direction=asc").items.map(item => item.title), ["v0.1.0", "v0.3.3", "v0.3.10", "v1.1.0", "v1.6.0"]);
  const run = query("runs", "state=failure&size=20&page=2&sort=number&direction=asc");
  assert.equal(run.matching, 40);
  assert.equal(run.items.length, 20);
  assert.equal(run.items[0].number, 140, "runs older than the former thirty-row UI cap remain reachable");
  assert.equal(query("milestones", "state=open").matching, 1);
  const sprint = query("sprints").items[0];
  assert.equal(sprint.state, "active");
  assert.equal(sprint.progress, "25 %");
  for (const kind of ["issues", "pulls", "runs", "sprints", "releases", "milestones"]) {
    const result = query(kind, "size=50");
    assert(result.items.length <= 50);
    assert(Buffer.byteLength(JSON.stringify(result)) < 64 * 1024);
    assert(!JSON.stringify(result).includes("PRIVATE-BODY-CANARY"));
    assert(result.items.every(item => !Object.hasOwn(item, "filters")));
  }
});

test("partial publication evidence is unknown; sprint conflicts and source failures survive compact projections", async t => {
  const source = snapshot();
  source.objects.gitea.releases = null;
  source.objects.gitea.parts_failed.releases = { message: "Gitea /releases: HTTP 403" };
  source.metrics["K-05"].value[0].conflict = "Published release still active in plan";
  const query = await setup(t, source);
  const release = query("releases");
  assert(release.items.every(item => item.state === "unknown"));
  assert.equal(release.quality.complete, false);
  assert(query("sprints").items[0].warning.includes("still active"));
  const details = [...planningRecords(source, "sprints")][0].details;
  assert.match(JSON.stringify(details), /At least 5 closed.*pagination incomplete.*35-media.md/);
  assert.match(JSON.stringify([...planningRecords(source, "releases")]), /HTTP 403/);
});

test("full filter metadata is indexed while public previews stay bounded", async t => {
  const source = snapshot(), label = "feature-" + "x".repeat(100);
  source.objects.gitea.issues[0].labels = ["one", "two", "three", "four", label];
  const query = await setup(t, source);
  const result = query("issues", new URLSearchParams({ label }).toString());
  assert.equal(result.matching, 1);
  assert.equal(result.items[0].number, 1);
  assert.equal(result.items[0].labels.length, 4);
});

test("explicit reported failures outrank passed/skipped words without becoming actual CI", () => {
  for (const body of ["make check: 20 passed, 2 failures", "make check passed, 2 errors", "make check failed; rerun skipped", "make check: 1 error", "make check: 1 failure"]) assert.equal(reportedCheck(body).state, "red", body);
  for (const body of ["make check passed, 0 failures", "make check passed, no errors", "make check passed, 0 failed"]) assert.equal(reportedCheck(body).state, "green", body);
  const mixed = reportedCheck("make check failed at abc1234\nmake check rerun skipped");
  assert.equal(mixed.state, "red");
  assert.equal(mixed.ambiguous, true);
  assert.equal(mixed.sha, "abc1234");
  assert.equal(reportedCheck("make check must pass").state, "not_stated");
  assert.equal(reportedCheck("make check skipped").state, "skipped");
  assert.equal(reportedCheck("No check report"), null);
});

test("reported checks separate hypothetical failure requirements and conflicting attempts", () => {
  for (const body of ["make check must fail on invalid configuration", "`make check` should fail on bad input", "make check-fast: will fail on an invalid option"]) assert.equal(reportedCheck(body).state, "not_stated", body);
  assert.equal(reportedCheck("make check failed; should rerun").state, "red");
  const conflict = reportedCheck("make check failed at abc1234\nmake check passed at def5678");
  assert.equal(conflict.state, "red");
  assert.equal(conflict.ambiguous, true);
  assert.equal(conflict.sha, "abc1234", "a later success SHA never replaces failure provenance");
  assert.equal(reportedCheck("make check passed at def5678\nmake check failed at abc1234").ambiguous, true);
  assert.equal(reportedCheck("make check-fast passed at def5678\nmake check failed at abc1234").ambiguous, undefined, "different commands are not conflicting attempts of the same command");
  assert.equal(reportedCheck("make check failed at abc1234\nmake check must pass").ambiguous, undefined);
});

test("versioned lists sort the whole filtered result before paging and keep unversioned records last", async t => {
  const versions = ["v1", "v3.10-rc.2", "v4", "v0", "v3.9", "v3.10", "v3.10-rc.10", "backlog"];
  const source = snapshot();
  source.metrics["K-05"].value = versions.map(number => ({ number, label: number, planned_state: "planned" }));
  source.metrics["K-03"].value.releases = [];
  source.objects.gitea.milestones = versions.map((title, id) => ({ id: id + 1, title, state: "open" }));
  source.objects.gitea.releases = versions.map(tag => ({ tag, draft: false }));
  source.objects.gitea.tags = [];
  source.objects.plan = { changelog: [] };
  const query = await setup(t, source);
  const descending = ["v4", "v3.10", "v3.10-rc.10", "v3.10-rc.2", "v3.9", "v1", "v0", "backlog"];
  for (const kind of ["sprints", "releases", "milestones"]) {
    const pages = [1, 2, 3].flatMap(page => query(kind, `size=3&page=${page}`).items.map(item => item.title));
    assert.deepEqual(pages, descending, kind);
    assert.deepEqual(query(kind, "sort=version&direction=asc").items.map(item => item.title),
      [...descending.slice(0, -1)].reverse().concat("backlog"), kind);
    assert.deepEqual(query(kind, "q=v3&size=1&page=2").items.map(item => item.title), ["v3.10-rc.10"]);
  }
});
