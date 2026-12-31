// Tests for the source state (AK-51-05, R-51-05): freshness, aging, backoff.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { SourceState } from "../source-state.mjs";

const T0 = Date.UTC(2026, 9, 24, 12, 0, 0);
const at = (seconds) => new Date(T0 + seconds * 1000);
const ok = (data = { n: 1 }, extra = {}) => ({ data, ...extra });
const boom = (code = "EXIT") => Object.assign(new Error("broken"), { code });

describe("Status", () => {
  test("without a fetch the status is unknown", () => {
    assert.equal(new SourceState("git", 30).status(at(0)), "unknown");
  });

  test("fresh after success", () => {
    const state = new SourceState("git", 30);
    state.recordSuccess(ok(), at(0));
    assert.equal(state.status(at(0)), "fresh");
    assert.equal(state.status(at(10)), "fresh");
  });

  test("partial outage: partial while fresh", () => {
    const state = new SourceState("ailog", 30);
    state.recordSuccess(ok(), at(0));
    state.recordSuccess(ok({ n: 2 }, { partial: true, notes: ["Limit"] }), at(1));
    assert.equal(state.status(at(1)), "partial");
    assert.deepEqual(state.notes, ["Limit"]);
    assert.equal(state.status(at(61)), "stale", "partial ages like fresh");
  });

  test("stale exactly from the age of two intervals: 59 s fresh, 60 s stale", () => {
    const state = new SourceState("git", 30);
    state.recordSuccess(ok(), at(0));
    assert.equal(state.status(at(59)), "fresh");
    assert.equal(state.status(at(59.999)), "fresh");
    assert.equal(state.status(at(60)), "stale");
    assert.equal(state.status(at(600)), "stale");
  });

  test("threshold follows the interval (10 s → 20 s)", () => {
    const state = new SourceState("git", 10);
    state.recordSuccess(ok(), at(0));
    assert.equal(state.status(at(19)), "fresh");
    assert.equal(state.status(at(20)), "stale");
  });

  test("stale threshold adds the source's time limit to two intervals", () => {
    const git = new SourceState("git", 30, 15000);
    git.recordSuccess(ok(), at(0));
    assert.equal(git.status(at(60)), "fresh");
    assert.equal(git.status(at(74.999)), "fresh");
    assert.equal(git.status(at(75)), "stale");

    const stats = new SourceState("stats", 300, 120000);
    stats.recordSuccess(ok(), at(0));
    assert.equal(stats.status(at(600)), "fresh");
    assert.equal(stats.status(at(719.999)), "fresh");
    assert.equal(stats.status(at(720)), "stale");
  });

  test("two failures in a row make it stale, even if the data is young", () => {
    const state = new SourceState("git", 30);
    state.recordSuccess(ok(), at(0));
    state.recordFailure(boom(), at(5));
    state.recordFailure(boom(), at(10));
    assert.equal(state.status(at(10)), "stale");
  });

  test("two failures in a row are still stale even with a long interval and time limit", () => {
    const stats = new SourceState("stats", 300, 120000);
    stats.recordSuccess(ok(), at(0));
    stats.recordFailure(boom(), at(5));
    assert.equal(stats.status(at(5)), "fresh");
    stats.recordFailure(boom(), at(10));
    assert.equal(stats.status(at(10)), "stale");
  });

  test("a single failure stays fresh", () => {
    const state = new SourceState("git", 30);
    state.recordSuccess(ok(), at(0));
    state.recordFailure(boom("TIMEOUT"), at(10));
    assert.equal(state.status(at(10)), "fresh");
    assert.equal(state.error.code, "TIMEOUT");
    assert.deepEqual(state.data, { n: 1 }, "last state stays visible");
  });

  test("a success resets the failure counter and error", () => {
    const state = new SourceState("git", 30);
    state.recordSuccess(ok(), at(0));
    state.recordFailure(boom(), at(5));
    state.recordFailure(boom(), at(10));
    state.recordSuccess(ok(), at(15));
    assert.equal(state.failures, 0);
    assert.equal(state.error, null);
    assert.equal(state.status(at(15)), "fresh");
  });

  test("never succeeded after a failure: unavailable", () => {
    const state = new SourceState("git", 30);
    state.recordFailure(boom(), at(0));
    assert.equal(state.status(at(0)), "unavailable");
    assert.equal(state.data, null);
  });

  test("recordUnavailable: unavailable with reason, even after an earlier success", () => {
    const state = new SourceState("stats", 30);
    state.recordUnavailable("Script missing", at(0));
    assert.equal(state.status(at(0)), "unavailable");
    assert.equal(state.publicView(at(0)).unavailable_reason, "Script missing");
    state.recordSuccess(ok(), at(1));
    assert.equal(state.status(at(1)), "fresh");
    state.recordUnavailable("Script missing again", at(2));
    assert.equal(state.status(at(2)), "unavailable");
    assert.equal(state.data, null);
  });

  test("own error texts are capped at 300 characters, default code ERROR", () => {
    const state = new SourceState("git", 30);
    state.recordFailure(Object.assign(new Error("x".repeat(1000)), { expose: true }), at(0));
    assert.equal(state.error.code, "ERROR");
    assert.equal(state.error.message.length, 300);
  });

  test("foreign error texts (e.g. with a host path) are replaced by fixed messages (review #14)", () => {
    const state = new SourceState("plan", 30);
    const native = Object.assign(new Error("ENAMETOOLONG: name too long, open '/Users/canary-host-path/plan/x.md'"), { code: "ENAMETOOLONG" });
    state.recordFailure(native, at(0));
    assert.equal(state.error.code, "ENAMETOOLONG");
    assert.ok(!state.error.message.includes("/Users/"), state.error.message);
    assert.match(state.error.message, /path too long/);
  });
});

describe("Backoff", () => {
  test("before the first fetch a fetch is due immediately", () => {
    const state = new SourceState("git", 30);
    assert.equal(state.nextAttemptAt(), 0);
    assert.equal(state.isDue(at(0)), true);
  });

  test("normally after one interval", () => {
    const state = new SourceState("git", 30);
    state.recordSuccess(ok(), at(0));
    assert.equal(state.nextAttemptAt(), at(30).getTime());
    // Tolerance of one tick (1 s) so a cycle on the grid does not miss the source.
    assert.equal(state.isDue(at(28)), false);
    assert.equal(state.isDue(at(29)), true);
    assert.equal(state.isDue(at(30)), true);
  });

  test("after failures 30 → 60 → 120 → 300 s (plan 50, refresh; capped at 300 afterwards)", () => {
    const state = new SourceState("git", 30);
    const delays = [];
    let now = 0;
    for (let i = 0; i < 7; i++) {
      state.recordFailure(boom(), at(now));
      delays.push((state.nextAttemptAt() - at(now).getTime()) / 1000);
      now += 1000;
    }
    assert.deepEqual(delays, [30, 60, 120, 300, 300, 300, 300]);
  });

  test("success resets the backoff to the interval", () => {
    const state = new SourceState("git", 30);
    state.recordFailure(boom(), at(0));
    state.recordFailure(boom(), at(1));
    state.recordSuccess(ok(), at(2));
    assert.equal(state.nextAttemptAt(), at(32).getTime());
  });

  test("a 300 s (or longer) interval is not shortened after success, and failures cap at 300 s", () => {
    const stats = new SourceState("stats", 300, 120000);
    stats.recordSuccess(ok(), at(0));
    assert.equal(stats.nextAttemptAt(), at(300).getTime());
    assert.equal(stats.isDue(at(298)), false);
    assert.equal(stats.isDue(at(299)), true);
    assert.equal(stats.publicView(at(10)).interval_s, 300);

    const delays = [];
    let now = 300;
    for (let i = 0; i < 3; i++) {
      stats.recordFailure(boom(), at(now));
      delays.push((stats.nextAttemptAt() - at(now).getTime()) / 1000);
      now += 1000;
    }
    assert.deepEqual(delays, [300, 300, 300]);

    const slow = new SourceState("slow", 600);
    slow.recordSuccess(ok(), at(0));
    assert.equal(slow.nextAttemptAt(), at(600).getTime(), "MAX_BACKOFF_S does not shorten an interval after success");
    slow.recordFailure(boom(), at(600));
    assert.equal(slow.nextAttemptAt(), at(900).getTime(), "after a failure backoff is capped at 300 s");
  });
});

describe("Aging (AK-51-05)", () => {
  test("a failed fetch does not rejuvenate the data: last_success_at stays, age grows", () => {
    const state = new SourceState("ailog", 30);
    state.recordSuccess(ok(), at(0));
    state.recordFailure(boom(), at(30));
    assert.equal(state.lastSuccessAt.getTime(), at(0).getTime());
    assert.equal(state.observedAt.getTime(), at(30).getTime(), "observed_at is the last attempt");
    const view = state.publicView(at(40));
    assert.equal(view.last_success_at, at(0).toISOString());
    assert.equal(view.age_s, 40);
    assert.equal(view.failures, 1);
    assert.equal(view.error.code, "EXIT");
    assert.equal(state.publicView(at(55)).age_s, 55);
    assert.equal(state.status(at(60)), "stale", "stale after 60 s despite delayed backoff");
  });

  test("stale despite backoff: after two failures the next fetch is later than the stale transition", () => {
    const state = new SourceState("git", 30);
    state.recordSuccess(ok(), at(0));
    state.recordFailure(boom(), at(30));
    state.recordFailure(boom(), at(31));
    assert.equal(state.status(at(31)), "stale");
    assert.equal(state.isDue(at(60)), false, "backoff 60 s from the last attempt");
    assert.equal(state.status(at(60)), "stale");
  });

  test("contentView contains no timestamps", () => {
    const state = new SourceState("git", 30);
    state.recordSuccess(ok(), at(0));
    const json = JSON.stringify(state.contentView(at(1)));
    assert.equal(json.includes("2026"), false);
    assert.deepEqual(state.contentView(at(1)), state.contentView(at(20)));
  });
});
