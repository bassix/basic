// Tests for the workbench guardrails (issue #72, R-54-15): a task rated against the guideline of 300 product lines
// and two hours; unknown stays unknown. The tables are checked in the browser.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { taskAgainstGuideline } from "../../frontend/scripts/views/workbench-rules.js";

const guideline = { lines: 300, hours: 2 };

describe("Workbench tasks against the guideline (R-54-15)", () => {
  test("run time and product lines within, above and unknown", () => {
    const task = { created_at: "2026-10-26T08:00:00Z", ended_at: "2026-10-26T08:45:00Z", lines: { product: 120, tests: 400, docs: 50 } };
    assert.deepEqual(taskAgainstGuideline(task, guideline), { minutes: 45, minutesState: "within", lines: 120, linesState: "within" });
    assert.deepEqual(taskAgainstGuideline({ ...task, ended_at: "2026-10-26T10:30:00Z", lines: { product: 300 } }, guideline), { minutes: 150, minutesState: "above", lines: 300, linesState: "above" });
    assert.deepEqual(taskAgainstGuideline({ created_at: "x", ended_at: null, lines: null }, guideline), { minutes: null, minutesState: "unknown", lines: null, linesState: "unknown" });
  });
  test("a running task counts until now", () => {
    const now = Date.parse("2026-10-26T08:10:00Z");
    assert.equal(taskAgainstGuideline({ created_at: "2026-10-26T08:00:00Z", ended_at: null, lines: null }, guideline, now).minutes, 10);
  });
});
