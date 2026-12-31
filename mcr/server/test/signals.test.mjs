// Tests for the signal stream (issue #46, mcr/frontend/scripts/views/signals.js): all sources are merged before
// the cut, every signal carries date and age, a category and, where possible, a target.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { formatWhen } from "../../frontend/scripts/lib/format.js";
import { iterateSignals, toSignals } from "../../frontend/scripts/views/signals.js";

const now = Date.parse("2026-10-25T16:00:00Z");
const log = (minute, extra = {}) => ({ id: `log-${minute}`, time: new Date(now - minute * 60000).toISOString(), sender: "adam", recipient: "claude-code", event: "prompt", agent: "human", issue: null, ...extra });

describe("Signal stream (issue #46)", () => {
  test("raw signal iteration yields lazily before reading the next source", () => {
    const entry = log(0);
    const state = {
      snapshot: {
        objects: {
          log_events: [entry],
          get gitea() { throw new Error("later sources are not read before the first yield"); },
        },
      },
    };
    const first = iterateSignals(state).next();
    assert.equal(first.done, false);
    assert.deepEqual(first.value, {
      at: entry.time,
      category: "conversation",
      actor: "human",
      title: "Prompt to Claude",
      description: "no issue",
      open: { kind: "log", id: "log-0" },
    });
  });

  test("raw iteration preserves more than 300 signals while the view keeps its default limit", () => {
    const state = { snapshot: { objects: { log_events: Array.from({ length: 301 }, (_, i) => log(i)) } } };
    assert.equal([...iterateSignals(state)].length, 301);
    assert.equal(toSignals(state, { now }).length, 300);
  });

  test("provenance is opt-in, stable, unique and targets the original evidence IDs", () => {
    const entry = log(0);
    const state = { snapshot: { objects: { log_events: [entry], gitea: {
      pulls: [{ number: 45, title: "PR", state: "merged", created_at: "2026-10-25T14:00:00Z", merged_at: "2026-10-25T15:00:00Z", merge_sha: "merge45", reviews: [
        { id: 451, state: "APPROVED", at: "2026-10-25T14:30:00Z", reviewer: "reviewer", commit: "commit451" },
      ] }],
      releases: [{ tag: "v1.2.3", name: "Release", draft: false, published_at: "2026-10-25T13:00:00Z" }],
      runs: [{ id: 460, status: "completed", conclusion: "success", workflow: "ci.yml", title: "CI", branch: "develop", completed_at: "2026-10-25T12:00:00Z" }],
      issues: [{ number: 47, title: "Issue", state: "closed", created_at: "2026-10-25T11:00:00Z", closed_at: "2026-10-25T16:00:00Z" }],
    } } } };

    const ordinary = [...iterateSignals(state)];
    assert.deepEqual([...iterateSignals(state, { withProvenance: false })], ordinary);
    const first = [...iterateSignals(state, { withProvenance: true })];
    const second = [...iterateSignals(state, { withProvenance: true })];
    assert.deepEqual(first.map((signal) => signal.id), second.map((signal) => signal.id));
    assert.equal(new Set(first.map((signal) => signal.id)).size, first.length);
    assert.deepEqual(first.map(({ source, category, target }) => [source, category, target]), [
      ["ailog", "conversation", { kind: "log", id: entry.id }],
      ["gitea", "review", { kind: "pr", number: 45 }],
      ["gitea", "review", { kind: "pr", number: 45 }],
      ["gitea", "review", { kind: "pr", number: 45 }],
      ["gitea", "review", { kind: "release", tag: "v1.2.3" }],
      ["gitea", "ci", { kind: "run", id: 460 }],
      ["gitea", "issue", { kind: "issue", number: 47 }],
      ["gitea", "issue", { kind: "issue", number: 47 }],
    ]);
    assert.deepEqual(first.map(({ id }) => id), [
      "log-0",
      "gitea:pr:45:opened",
      "gitea:pr:45:merged:merge45",
      "gitea:review:451",
      "gitea:release:v1.2.3",
      "gitea:run:460",
      "gitea:issue:47:opened",
      "gitea:issue:47:closed",
    ]);
    assert.equal(ordinary.every((signal) => !("id" in signal) && !("source" in signal) && !("target" in signal)), true);
  });

  test("provenance marks missing source IDs absent instead of deriving them from display text", () => {
    const state = { snapshot: { objects: { log_events: [{ ...log(0), id: undefined }], gitea: {
      pulls: [{ number: null, title: "PR", state: "merged", created_at: "2026-10-25T14:00:00Z", merged_at: null, merge_sha: null, reviews: [{ state: "APPROVED", at: "2026-10-25T14:30:00Z" }] }],
      releases: [{ tag: null, name: "Release", draft: false, published_at: "2026-10-25T13:00:00Z" }],
      runs: [{ status: "completed", conclusion: "success", workflow: "ci.yml", title: "CI", branch: "develop", completed_at: "2026-10-25T12:00:00Z" }],
      issues: [{ number: null, title: "Issue", state: "closed", created_at: "2026-10-25T11:00:00Z", closed_at: "2026-10-25T16:00:00Z" }],
    } } } };
    const signals = [...iterateSignals(state, { withProvenance: true })];
    assert.equal(signals.every((signal) => signal.id === null), true);
    assert.deepEqual(signals.map((signal) => signal.target), [
      { kind: "log", id: null },
      { kind: "pr", number: null },
      { kind: "pr", number: null },
      { kind: "pr", number: null },
      { kind: "release", tag: null },
      { kind: "run", id: null },
      { kind: "issue", number: null },
      { kind: "issue", number: null },
    ]);
  });

  test("log and Gitea are merged before the cut: a newer merge is not pushed out by many older log entries", () => {
    const state = {
      snapshot: {
        objects: {
          log_events: Array.from({ length: 50 }, (_, i) => log(i + 10)),
          gitea: { pulls: [{ number: 45, title: "x", state: "merged", created_at: new Date(now - 3600000).toISOString(), merged_at: new Date(now - 60000).toISOString(), reviews: [], closes: [], refs: [] }], issues: [], runs: [{ status: "completed", conclusion: "failure", workflow: ".gitea/workflows/ci.yml", title: "CI", branch: "develop", completed_at: new Date(now - 5 * 60000).toISOString() }], releases: [] },
        },
      },
    };
    const signals = toSignals(state, { now });
    assert.deepEqual(signals.slice(0, 3).map((s) => [s.title, s.category]), [["PR #45 merged", "review"], ["CI failure: ci.yml", "ci"], ["Prompt to Claude", "conversation"]]);
    assert.deepEqual(signals[0].open, { kind: "pr", number: 45 });
    assert.deepEqual(signals[2].open, { kind: "log", id: "log-10" });
    assert.equal(signals[1].tone, "danger");
    assert.ok(signals.filter((s) => s.category === "ci").length === 1, "a category filter finds CI even behind many log entries");
  });

  test("date and age: yesterday never looks like today; unknown times are left out", () => {
    const when = formatWhen(new Date(now - 26 * 3600000).toISOString(), now);
    assert.match(when.date, /^24\.10\., \d{2}:\d{2}$/);
    assert.equal(when.age, "26 h ago");
    assert.equal(toSignals({ snapshot: { objects: { log_events: [log(0, { time: null })] } } }, { now }).length, 0);
  });

  test("the category applies before the cut: one older CI run behind 300 newer log entries is found", () => {
    const state = { snapshot: { objects: { log_events: Array.from({ length: 300 }, (_, i) => log(i)), gitea: { pulls: [], issues: [], releases: [], runs: [{ status: "completed", conclusion: "success", workflow: "ci.yml", title: "CI", branch: "develop", completed_at: new Date(now - 1000 * 60000).toISOString() }] } } } };
    assert.equal(toSignals(state, { limit: 12, now }).some((s) => s.category === "ci"), false, "not among the twelve newest of all");
    assert.deepEqual(toSignals(state, { category: "ci", limit: 12, now }).map((s) => s.title), ["CI success: ci.yml"]);
  });
});
