import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import { parsePlanReadme } from "../adapters/plan.mjs";
import { currentSprint, sprintProgress } from "../metrics/project.mjs";
import { buildMetrics } from "../metrics/index.mjs";

const table = (rows) => `## Sprints\n\n| Sprint | Goal | Backlog | Release | State |\n|---|---|---|---|---|\n${rows}\n`;
const rows = "| 4 | Admin access | docs | v0.3.0 | completed |\n| 5 | Review release (was v0.3.0) | Release issue #423 | v0.4.0 | active |\n| 6 | Build-out | docs | v0.5.0 | planned |";
const plan = () => parsePlanReadme(table(rows));
const milestone = (id, title, state = "open") => ({ id, title, state, open_issues: 2, closed_issues: 3 });
const gitea = () => ({ issues: [], pulls: [], milestones: [milestone(4, "sprint-04", "closed"), milestone(11, "v0.4.0"), milestone(12, "v0.5.0")] });

test("explicit columns resolve the current release despite historical versions in the goal", () => {
  const parsed = plan();
  assert.equal(parsed.sprints[1].release, "v0.4.0");
  assert.deepEqual(parsed.releases.map((r) => r.release), ["v0.3.0", "v0.4.0", "v0.5.0"]);
  const progress = sprintProgress(parsed, gitea(), false);
  assert.deepEqual(currentSprint(progress), { value: 5, release: "v0.4.0", candidates: [5], reason: null });
  assert.equal(progress[0].milestone.title, "sprint-04");
  assert.deepEqual([progress[1].open, progress[1].closed, progress[1].percent, progress[1].closed_with_merged_pr], [2, 3, 60, null]);
});

test("the active plan row wins over an earlier future release milestone", () => {
  const p = plan();
  p.sprints[1].state = "completed";
  p.sprints[2].state = "active";
  const progress = sprintProgress(p, gitea(), true);
  assert.equal(currentSprint(progress).value, 6);
  assert.equal(progress.find((s) => s.number === 5).milestone.title, "v0.4.0");
});

test("a missing, closed or duplicate target milestone cannot produce a current sprint", () => {
  for (const targets of [[], [milestone(11, "v0.4.0", "closed")], [milestone(11, "v0.4.0"), milestone(15, "v0.4.0")]]) {
    const result = currentSprint(sprintProgress(plan(), { ...gitea(), milestones: targets }, false));
    assert.equal(result.value, null);
    assert.ok(result.reason);
  }
});

test("missing or multiple active rows and invalid releases are diagnosed", () => {
  for (const invalid of [rows.replace("active", "planned"), rows.replace("planned", "active"), rows.replace("v0.4.0 | active", "— | active"), rows.replace("v0.4.0 | active", "latest | active"), rows.replace("completed", "paused"), rows.replace("v0.5.0", "v0.4.0"), rows.replace("| 6 |", "| 5 |")]) {
    assert.throws(() => parsePlanReadme(table(invalid)), (error) => error.code === "FORMAT");
  }
  assert.throws(() => parsePlanReadme(table(rows).replace(" | State |", " | Lifecycle |")), /maintained together/);
});

test("a missing plan cannot fall back to an unrelated open historical sprint", () => {
  const data = { ...gitea(), milestones: [milestone(1, "sprint-01")], tags: [], branches: {} };
  const result = buildMetrics({ gitea: data }, [{ id: "gitea", status: "fresh" }])["K-01"];
  assert.equal(result.value, null);
  assert.match(result.unknown_reason, /plan unavailable/);
});

const releaseTable = (rows) => `## Releases\n\n| Release | Goal | Milestone | Status |\n|---|---|---|---|\n${rows}\n`;
const releaseRows = "| v1.0.1 | Stable starter | [v1.0.1](https://git.example/milestone/9) | released |\n| v2.0.0 | Unified Pages | [v2.0.0](https://git.example/milestone/18) | active |\n| v2.1.0 | Pages depth | [v2.1.0](https://git.example/milestone/24) | planned |";

test("the release table supplies goal and state; progress and the active release come from the Gitea milestones", () => {
  const parsed = parsePlanReadme(releaseTable(releaseRows));
  assert.deepEqual(parsed.sprints.map((r) => [r.release, r.state, r.number]), [["v1.0.1", "completed", null], ["v2.0.0", "active", null], ["v2.1.0", "planned", null]]);
  assert.equal(parsed.sprints[1].goal, "Unified Pages");
  const milestones = [milestone(9, "v1.0.1", "closed"), milestone(18, "v2.0.0"), milestone(24, "v2.1.0"), milestone(22, "backlog")];
  const progress = sprintProgress(parsed, { issues: [], pulls: [], releases: [{ tag: "v1.0.1" }], milestones }, true);
  assert.deepEqual(progress.map((p) => p.label), ["v1.0.1", "v2.0.0", "v2.1.0", "backlog"]);
  assert.deepEqual(currentSprint(progress), { value: "v2.0.0", release: "v2.0.0", label: "v2.0.0", candidates: ["v2.0.0"], reason: null });
  assert.equal(progress[1].percent, 60);
  assert.equal(progress[1].goal, "Unified Pages");
});

test("an open release milestone without a table row and a published active release are visible conflicts", () => {
  const parsed = parsePlanReadme(releaseTable(releaseRows));
  const progress = sprintProgress(parsed, { issues: [], pulls: [], releases: [], milestones: [milestone(18, "v2.0.0"), milestone(30, "v2.4.0")] }, true);
  assert.match(progress.find((p) => p.label === "v2.4.0").conflict, /no row in the plan\/README\.md release table/);
  const published = sprintProgress(parsed, { issues: [], pulls: [], releases: [{ tag: "v2.0.0" }], milestones: [milestone(18, "v2.0.0")] }, true);
  assert.equal(currentSprint(published).value, null);
});

test("invalid release tables are diagnosed", () => {
  for (const invalid of [releaseRows.replace("active", "planned"), releaseRows.replace("planned", "active"), releaseRows.replace("| v2.1.0 |", "| 2.1 |"), releaseRows.replace("planned", "paused"), releaseRows.replace("v2.1.0 | Pages", "v2.0.0 | Pages")]) {
    assert.throws(() => parsePlanReadme(releaseTable(invalid)), (error) => error.code === "FORMAT");
  }
});

test("the maintained repository plan lists one active release and no retired sprint numbering", () => {
  const markdown = readFileSync(new URL("../../../plan/README.md", import.meta.url), "utf8");
  const parsed = parsePlanReadme(markdown);
  assert.equal(parsed.sprints.filter((s) => s.state === "active").length, 1);
  assert.ok(parsed.sprints.every((s) => /^v\d+\.\d+\.\d+$/.test(s.release) && s.goal));
  assert.equal(new Set(parsed.sprints.map((s) => s.release)).size, parsed.sprints.length);
  assert.doesNotMatch(markdown, /^## Sprints/m);
});
