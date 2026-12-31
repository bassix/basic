import test from "node:test";
import assert from "node:assert/strict";
import { normalizeIssue, normalizeComment } from "../metrics/gitea.mjs";
import { declaredPoints, deliveredPoints } from "../metrics/velocity.mjs";

test("Gitea estimates count an issue once; an unlabeled issue remains in weekly throughput", () => {
  const base = { state: "closed", closed_at: "2026-12-10T12:00:00+01:00" };
  const make = (number, body, labels = []) => normalizeIssue({ ...base, number, body, labels: labels.map(name => ({ name })) });
  const a = make(1, "13 story points (designer M2).", ["sprint:50"]);
  a.pull = {state:"merged",link:"closes"};
  const b = make(2, "8 story points.");
  const c = make(3, "", ["sprint:50"]);
  c.completed_explicitly = true;
  c.comments_current = true;
  c.comments = [normalizeComment({body:"Story points (Codex, independent): 5"}, new Set())];
  const d = make(4, "No estimate, 30 minutes", ["sprint:50"]);
  const e = make(5, "Story points: 2\nStory points: 3", ["sprint:49"]);
  const f = make(6, "3 story points.", ["sprint:1"]);
  f.pull = {state:"merged",link:"closes"};
  f.milestone = {title:"v0.5.0"};
  const cancelled = make(8, "13 story points.", ["duplicate", "sprint:50"]);
  const report = deliveredPoints([a,b,c,d,e,f,a,cancelled,{...a,state:"open",number:7}]);
  assert.deepEqual(report.weeks, [{label:"2026-W50", closed:6, estimated:4, points:29}]);
  assert.equal(report.sprints.find(s => s.label === "2026-W50").points,18);
  assert.equal(report.sprints.find(s => s.label === "v0.5.0 / sprint:1").points,3);
  assert.equal(report.coverage.conflicting,1);
  assert.equal(report.coverage.excluded,1);
  assert.equal(report.coverage.unverified,1);
  assert.equal(report.coverage.missing,1);
  assert.equal(report.coverage.unassigned,2);
  assert.deepEqual(declaredPoints("Story points: to be estimated\nIf over 13 story points, split"),[]);
});

test("assigned sprints follow actual delivery time across years and retain historical release labels", () => {
  const closes = (number, date, label, title) => ({
    number, state: "closed", closed_at: date, labels: [label], milestone: {title},
    completed_explicitly: true, story_point_values: [3],
  });
  const historical = closes(1, "2025-11-24T11:00:00Z", "sprint:1", "v0.5.0");
  const thisYear = closes(2, "2026-01-05T11:00:00Z", "sprint:2", "v4");
  const lastYear = closes(3, "2025-12-22T11:00:00Z", "sprint:52", "v3.10");
  const expected = ["2026-W02", "2025-W52", "v0.5.0 / sprint:1"];
  for (const issues of [[historical, thisYear, lastYear], [lastYear, historical, thisYear]]) {
    const result = deliveredPoints(issues);
    assert.deepEqual(result.sprints.map(row => row.label), expected);
    assert.deepEqual(result.weeks.map(row => row.label), ["2026-W02", "2025-W52", "2025-W48"]);
  }
});


test("release-scoped sprint labels from retired milestones stay in history even when they are the only evidence", async () => {
  const { sprintPeriods } = await import("../../frontend/scripts/views/releases.js");
  const history = ["v1.2.0 / sprint:1", "v0.5.0 / sprint:2"].map(label => ({ label }));
  const current = [{ label: "2026-W50" }, { label: "v3.6.0 / sprint:1" }];
  assert.deepEqual(sprintPeriods(history, "v3.6.0"), { current: [], history });
  assert.deepEqual(sprintPeriods([history[0], ...current, history[1]], "v3.6.0"), { current, history });
});
