import { test } from "node:test";
import assert from "node:assert/strict";
import { pagingPreferences } from "../../frontend/scripts/lib/list-paging.js";

test("supported page choices survive a return; old free-form sizes reset only their own list", t => {
  const values = new Map([
    ["mcr.paging.backlog-issues", JSON.stringify({ size: 7, page: 4 })],
    ["mcr.paging.activity.history", JSON.stringify({ size: 40, page: 3 })],
  ]);
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  Object.defineProperty(globalThis, "localStorage", { configurable: true, value: {
    getItem: key => values.get(key),
    setItem: (key, value) => values.set(key, value),
  } });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else delete globalThis.localStorage;
  });
  const issues = pagingPreferences("backlog-issues");
  assert.deepEqual(issues.value, { size: 20, page: 1 });
  issues.remember({ size: 100, page: 2 });
  assert.deepEqual(pagingPreferences("backlog-issues").value, { size: 100, page: 2 });
  assert.deepEqual(pagingPreferences("activity.history").value, { size: 40, page: 3 });
});
