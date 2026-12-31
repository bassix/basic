import assert from "node:assert/strict";
import { test } from "node:test";
import { planningRecords, releaseMilestones } from "../../frontend/scripts/lib/planning-records.js";

const item = (number, planned_state = null, state = "open") => ({ number, label: number, planned_state, milestone: { title: number, state }, open: 0, closed: 0, goal: "g" });
const all = [item("backlog"), item("sprint-01", null, "closed"), item("v1.0.1", "completed", "closed"), item("v2.2.0", "planned"), item("v0.5.0", "completed", "closed"), item("v2.0.0", "active"),
  item("v2.1.0", "planned"), item("v1.2.0", null, "closed"), item("v1.0.0", "completed", "closed"), item("legacy-x"), item("v2.10.0", "planned")];

test("only release milestones and the backlog are listed: active, planned ascending, released descending, backlog last", () => {
  assert.deepEqual(releaseMilestones(all).map((i) => i.number), ["v2.0.0", "v2.1.0", "v2.2.0", "v2.10.0", "v1.2.0", "v1.0.1", "v1.0.0", "v0.5.0", "backlog"]);
});

test("retired sprint-NN and other legacy milestones never appear, and the input is not mutated", () => {
  const copy = structuredClone(all);
  const listed = releaseMilestones(all).map((i) => i.number);
  for (const retired of ["sprint-01", "legacy-x"]) assert.ok(!listed.includes(retired));
  assert.deepEqual(all, copy);
  assert.deepEqual(releaseMilestones([item("sprint-02")]), []);
});

test("the sprints list projection numbers the records in that order", () => {
  const snapshot = { metrics: { "K-05": { value: all } } };
  const records = [...planningRecords(snapshot, "sprints")];
  assert.deepEqual(records.map((r) => r.title), ["v2.0.0", "v2.1.0", "v2.2.0", "v2.10.0", "v1.2.0", "v1.0.1", "v1.0.0", "v0.5.0", "backlog"]);
  assert.deepEqual(records.map((r) => r.number), [1, 2, 3, 4, 5, 6, 7, 8, 9]);
});
