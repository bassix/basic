import { test } from "node:test";
import assert from "node:assert/strict";
import { sourceSummary } from "../../frontend/scripts/views/freshness.js";

test("collapsed source health keeps partial, stale and unavailable counts visible", () => {
  assert.equal(sourceSummary([{ status: "fresh" }, { status: "fresh" }, { status: "partial" }, { status: "stale" }, { status: "unavailable" }]), "Sources · 2 current · 1 partial · 1 stale · 1 unavailable");
});
test("absent or unrecognized source evidence never becomes healthy", () => {
  assert.equal(sourceSummary(), "Sources not collected");
  assert.equal(sourceSummary(null), "Sources unavailable");
  assert.equal(sourceSummary([{ status: "probably healthy" }]), "Sources · 1 unknown");
});
test("an API outage explicitly labels the retained source state as last known", () => {
  assert.equal(sourceSummary([{ status: "fresh" }], true), "Last known sources · 1 current");
});
