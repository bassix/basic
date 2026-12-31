// Tests for collection (AK-51-03, AK-51-05, AK-51-10; R-51-03, R-51-05, R-51-10).
// Fake adapters and an adjustable clock; `start()` with real timers does not occur.
import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Collector, deriveEvents } from "../collector.mjs";
import { sourceError } from "../errors.mjs";
import { SourceState } from "../source-state.mjs";
import { SnapshotStore } from "../store.mjs";

const T0 = Date.UTC(2026, 9, 24, 12, 0, 0);
const dirs = [];
let time;

function setup(adapters, { intervalS = 30, timeouts } = {}) {
  const dir = mkdtempSync(join(tmpdir(), "mcr-collector-"));
  dirs.push(dir);
  const store = new SnapshotStore(dir);
  store.load();
  const collector = new Collector({ adapters, store, intervalS, clock: () => new Date(time.t), timeouts });
  return { collector, store };
}

// fake: adapter with a call counter; `behavior` may be a function that returns data or throws.
function fake(id, behavior = () => ({ data: { id } }), extra = {}) {
  const adapter = {
    id,
    calls: 0,
    behavior,
    async run(context) {
      adapter.calls += 1;
      return adapter.behavior(context, adapter.calls);
    },
    ...extra,
  };
  return adapter;
}

const gitData = (head) => ({ data: { head, branch: "main", detached: false, changed_tracked: 0, untracked: 0 } });
const sourceOf = (collector, id) => collector.view().freshness.sources.find((source) => source.id === id);
const boom = (code = "EXIT") => Object.assign(new Error("broken"), { code });

function gate() {
  let release;
  const promise = new Promise((resolve) => {
    release = resolve;
  });
  return { promise, release };
}

beforeEach(() => {
  time = { t: T0 };
});
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("Shared cache (AK-51-03)", () => {
  test("many readers via view() do not increase source_fetches, only cycles do", async () => {
    const git = fake("git", () => gitData("a1"));
    const plan = fake("plan", () => ({ data: { sprints: [], releases: [] } }));
    const { collector } = setup([git, plan]);
    await collector.runCycle("start");
    assert.equal(collector.health().source_fetches, 2);
    const revisions = new Set();
    for (let i = 0; i < 500; i++) {
      for (const client of ["browser-1", "browser-2"]) {
        const { snapshot } = collector.view();
        revisions.add(`${client}:${snapshot.revision}`);
      }
    }
    assert.deepEqual([...revisions].sort(), ["browser-1:1", "browser-2:1"]);
    assert.equal(collector.health().source_fetches, 2);
    assert.equal(git.calls + plan.calls, 2);
    // only the next due cycle fetches the sources again
    time.t = T0 + 30_000;
    await collector.runCycle("timer");
    assert.equal(collector.health().source_fetches, 4);
  });

  test("a cycle before it is due does not fetch the sources", async () => {
    const git = fake("git", () => gitData("a1"));
    const { collector } = setup([git]);
    await collector.runCycle("start");
    time.t = T0 + 10_000;
    await collector.runCycle("timer");
    assert.equal(git.calls, 1);
    assert.equal(collector.health().source_fetches, 1);
  });

  test("two clients see the same revision and the same metrics", async () => {
    const { collector } = setup([fake("git", () => gitData("a1"))]);
    await collector.runCycle("start");
    const a = collector.view().snapshot;
    const b = collector.view().snapshot;
    assert.equal(a, b);
    assert.deepEqual(a.metrics, b.metrics);
  });
});

describe("Merging", () => {
  test("runCycle during a running cycle returns the same promise", async () => {
    const hold = gate();
    const git = fake("git", async () => {
      await hold.promise;
      return gitData("a1");
    });
    const { collector } = setup([git]);
    const first = collector.runCycle("timer");
    const second = collector.runCycle("manual");
    assert.strictEqual(first, second);
    hold.release();
    await first;
    assert.equal(git.calls, 1);
    assert.equal(collector.health().cycle, 1);
    // afterwards a new cycle is possible
    const third = collector.runCycle("timer");
    assert.notStrictEqual(third, first);
    await third;
    assert.equal(collector.health().cycle, 2);
  });
});

const withoutDone = ({ done, ...rest }) => rest;

describe("refresh()", () => {
  test("accepted, then rejected within 5 s with retry_after_ms, then accepted again", async () => {
    const git = fake("git", () => gitData("a1"));
    const { collector } = setup([git]);
    assert.deepEqual(withoutDone(collector.refresh()), { accepted: true, joined: false });
    await collector.whenIdle();
    assert.equal(git.calls, 1, "manual fetch forces the fetch");
    time.t = T0 + 1000;
    assert.deepEqual(withoutDone(collector.refresh()), { accepted: false, retry_after_ms: 4000 });
    await collector.whenIdle();
    assert.equal(git.calls, 1, "rejected call starts no cycle");
    assert.equal(collector.health().cycle, 1);
    time.t = T0 + 4999;
    assert.equal(collector.refresh().accepted, false);
    time.t = T0 + 5000;
    assert.deepEqual(withoutDone(collector.refresh()), { accepted: true, joined: false });
    await collector.whenIdle();
    assert.equal(git.calls, 2);
    assert.equal(collector.health().cycle, 2);
  });

  test("during a running cycle refresh() joins it, even within the minimum gap", async () => {
    const hold = gate();
    const git = fake("git", async () => {
      await hold.promise;
      return gitData("a1");
    });
    const { collector } = setup([git]);
    const running = collector.runCycle("timer");
    assert.deepEqual(withoutDone(collector.refresh()), { accepted: true, joined: true });
    assert.deepEqual(withoutDone(collector.refresh()), { accepted: true, joined: true });
    hold.release();
    await running;
    await collector.whenIdle();
    assert.equal(git.calls, 1);
    assert.equal(collector.health().cycle, 1);
  });
});

describe("tick() (fixed intervals)", () => {
  test("no cycle before nextCycleAt, exactly one when due, fixed intervals even when late", async () => {
    const git = fake("git", () => gitData("a1"));
    const { collector } = setup([git]);
    collector.nextCycleAt = T0 + 5_000;
    await collector.tick();
    assert.equal(collector.health().cycle, 0);
    time.t = T0 + 4_999;
    await collector.tick();
    assert.equal(collector.health().cycle, 0);
    time.t = T0 + 5_000;
    await collector.tick();
    assert.equal(collector.health().cycle, 1);
    assert.equal(collector.nextCycleAt, T0 + 35_000);
    time.t = T0 + 6_000;
    await collector.tick();
    await collector.tick();
    assert.equal(collector.health().cycle, 1, "only status evaluation in between");
    // Lateness: the tick stays on the grid, no catching up of several cycles
    time.t = T0 + 42_000;
    await collector.tick();
    assert.equal(collector.health().cycle, 2);
    assert.equal(collector.nextCycleAt, T0 + 65_000);
    await collector.tick();
    assert.equal(collector.health().cycle, 2);
    time.t = T0 + 65_000;
    await collector.tick();
    assert.equal(collector.health().cycle, 3);
    assert.equal(collector.nextCycleAt, T0 + 95_000);
    time.t = T0 + 500_000;
    await collector.tick();
    assert.equal(collector.health().cycle, 4);
    assert.equal(collector.nextCycleAt, T0 + 515_000);
  });

  test("status change without a fetch: stale is published after two intervals plus the time limit, the adapter is not called", async () => {
    const git = fake("git", () => gitData("a1"));
    const { collector, store } = setup([git]);
    await collector.runCycle("start");
    collector.nextCycleAt = T0 + 10 * 60_000; // no cycle in sight, only the per-second evaluation runs
    assert.equal(store.current.revision, 1);
    assert.equal(store.current.sources[0].status, "fresh");
    const cycles = collector.health().cycle;

    time.t = T0 + 64_000;
    await collector.tick();
    assert.equal(store.current.revision, 1, "still fresh at 64 s (2 * 30 s + 5 s time limit), no new revision");

    time.t = T0 + 65_000;
    await collector.tick();
    assert.equal(git.calls, 1, "no new fetch");
    assert.equal(collector.health().cycle, cycles, "no new cycle");
    assert.equal(collector.health().source_fetches, 1);
    assert.equal(store.current.revision, 2);
    assert.equal(store.current.sources[0].status, "stale");
    assert.equal(sourceOf(collector, "git").status, "stale");
    assert.equal(sourceOf(collector, "git").age_s, 65);
    assert.ok(store.events.some((e) => e.kind === "source" && e.title.includes("fresh → stale")), "change produces an event");

    time.t = T0 + 120_000;
    await collector.tick();
    assert.equal(store.current.revision, 2, "further aging without a status change stays without a revision");
    assert.equal(sourceOf(collector, "git").age_s, 120, "data age grows in the freshness block");
  });
});

describe("Outages (AK-51-05)", () => {
  test("failing source keeps the last state with an error, others stay fresh, stale after two failures", async () => {
    let failing = false;
    const git = fake("git", () => {
      if (failing) throw boom("EXIT");
      return gitData("a1");
    });
    const plan = fake("plan", () => ({ data: { sprints: [{ sprint: "1" }], releases: [] } }));
    const { collector, store } = setup([git, plan]);
    await collector.runCycle("start");
    assert.equal(store.current.local.head, "a1");

    failing = true;
    time.t = T0 + 30_000;
    await collector.runCycle("timer");
    assert.equal(store.current.local.head, "a1", "last state stays in the snapshot");
    assert.deepEqual(store.current.objects.plan.sprints, [{ sprint: "1" }]);
    let view = sourceOf(collector, "git");
    assert.equal(view.error.code, "EXIT");
    assert.equal(view.failures, 1);
    assert.equal(view.status, "fresh");
    assert.equal(view.age_s, 30);
    assert.equal(view.last_success_at, new Date(T0).toISOString(), "failure does not rejuvenate the data");
    assert.equal(sourceOf(collector, "plan").status, "fresh");
    assert.equal(sourceOf(collector, "plan").failures, 0);
    assert.equal(store.current.sources.find((s) => s.id === "git").error, "EXIT");

    time.t = T0 + 60_000;
    await collector.runCycle("timer");
    view = sourceOf(collector, "git");
    assert.equal(view.failures, 2);
    assert.equal(view.status, "stale");
    assert.equal(view.age_s, 60);
    assert.equal(store.current.local.head, "a1");
    assert.equal(sourceOf(collector, "plan").status, "fresh");
  });

  test("backoff delays the fetch, not the stale status", async () => {
    let failing = false;
    const git = fake("git", () => {
      if (failing) throw boom("EXIT");
      return gitData("a1");
    });
    const { collector } = setup([git]);
    await collector.runCycle("start");
    failing = true;
    time.t = T0 + 30_000;
    await collector.runCycle("timer"); // Failure 1, next fetch T0+60 s
    time.t = T0 + 60_000;
    await collector.runCycle("timer"); // Failure 2, next fetch T0+120 s
    assert.equal(git.calls, 3);
    time.t = T0 + 100_000;
    await collector.runCycle("timer");
    assert.equal(git.calls, 3, "no fetch during backoff");
    assert.equal(sourceOf(collector, "git").status, "stale");
  });

  test("recovery: a success makes the source fresh again and clears the error", async () => {
    let failing = true;
    const git = fake("git", () => {
      if (failing) throw boom("EXIT");
      return gitData("b2");
    });
    const { collector, store } = setup([git]);
    await collector.runCycle("start");
    assert.equal(sourceOf(collector, "git").status, "unavailable");
    failing = false;
    time.t = T0 + 30_000;
    await collector.runCycle("timer");
    assert.equal(sourceOf(collector, "git").status, "fresh");
    assert.equal(sourceOf(collector, "git").error, null);
    assert.equal(store.current.local.head, "b2");
  });

  test("timeout: an adapter that never answers yields the code TIMEOUT and aborts", async () => {
    let aborted = false;
    const hang = fake("git", ({ signal }) => {
      signal.addEventListener("abort", () => {
        aborted = true;
      });
      return new Promise(() => {});
    });
    const { collector } = setup([hang], { timeouts: { git: 50 } });
    const before = Date.now();
    await collector.runCycle("start");
    assert.ok(Date.now() - before < 2000);
    assert.equal(sourceOf(collector, "git").error.code, "TIMEOUT");
    assert.equal(sourceOf(collector, "git").status, "unavailable");
    assert.equal(aborted, true);
  });

  test("adapter with unavailable result: source unavailable with reason, without error", async () => {
    const stats = fake("stats", () => ({ unavailable: "Script missing" }));
    const { collector } = setup([stats]);
    await collector.runCycle("start");
    const view = sourceOf(collector, "stats");
    assert.equal(view.status, "unavailable");
    assert.equal(view.unavailable_reason, "Script missing");
    assert.equal(view.error, null);
  });
});

describe("Sources outside the time budget", () => {
  test("outsideBudget does not delay publication; the result appears in the next cycle", async () => {
    const hold = gate();
    const git = fake("git", () => gitData("a1"));
    const stats = fake(
      "stats",
      async (_context, call) => {
        if (call === 1) await hold.promise;
        return { data: { lines: ["total 1"], truncated: false } };
      },
      { outsideBudget: true },
    );
    const { collector, store } = setup([git, stats], { timeouts: { stats: 20_000 } });
    await collector.runCycle("start");
    assert.equal(store.current.revision, 1, "published although stats is still running");
    assert.equal(stats.calls, 1);
    assert.equal(store.current.objects.stats, null);
    assert.equal(sourceOf(collector, "stats").status, "unknown");
    assert.equal(sourceOf(collector, "git").status, "fresh");

    hold.release();
    await collector.whenIdle();
    assert.equal(store.current.revision, 1, "the result does not appear without a cycle");
    assert.equal(store.current.objects.stats, null);

    time.t = T0 + 30_000;
    await collector.runCycle("timer");
    await collector.whenIdle();
    assert.equal(store.current.revision, 2);
    assert.deepEqual(store.current.objects.stats, { lines: ["total 1"], truncated: false });
    assert.equal(sourceOf(collector, "stats").status, "fresh");
  });

  test("at most one run per background source at a time", async () => {
    const hold = gate();
    const stats = fake(
      "stats",
      async () => {
        await hold.promise;
        return { data: { lines: [], truncated: false } };
      },
      { outsideBudget: true },
    );
    const { collector } = setup([fake("git", () => gitData("a1")), stats], { timeouts: { stats: 20_000 } });
    await collector.runCycle("start");
    await collector.runCycle("manual");
    await collector.runCycle("manual");
    assert.equal(stats.calls, 1);
    hold.release();
    await collector.whenIdle();
    assert.equal(stats.calls, 1);
  });

  test("dependsOn passes on the dependency's data", async () => {
    let seen;
    const ailog = fake("ailog", () => ({ data: { events: [], quality: {}, signature: "sig-1" } }));
    const stats = fake(
      "stats",
      ({ dependency }) => {
        seen = dependency;
        return { data: { lines: [], truncated: false } };
      },
      { outsideBudget: true, dependsOn: "ailog" },
    );
    const { collector } = setup([ailog, stats]);
    await collector.runCycle("start");
    await collector.whenIdle();
    assert.equal(seen.signature, "sig-1");
  });
});

describe("no side effects with an unchanged state (AK-51-10)", () => {
  const entry = (n) => ({ id: `id-${n}`, time: `2026-10-24T12:0${n}:00+02:00`, time_known: true, issue: 12, sender: "codex", recipient: "claude-code", event: "prompt", session: `s-${n}`, tokens: null });
  const logData = (count) => ({ data: { events: Array.from({ length: count }, (_, i) => entry(i + 1)), quality: { files: count }, signature: `sig-${count}` } });

  test("same state over ten cycles: no new revision, no new events", async () => {
    const git = fake("git", () => gitData("a1"));
    const ailog = fake("ailog", () => logData(2));
    const { collector, store } = setup([git, ailog]);
    await collector.runCycle("start");
    assert.equal(store.current.revision, 1);
    assert.deepEqual(store.events, [], "baseline produces no events");
    const hash = store.current.content_hash;
    for (let i = 0; i < 10; i++) {
      time.t += 30_000;
      await collector.runCycle("timer");
    }
    assert.equal(store.current.revision, 1);
    assert.equal(store.current.content_hash, hash);
    assert.deepEqual(store.events, []);
    assert.equal(collector.health().cycle, 11);
    assert.equal(git.calls, 11, "every due cycle reads without changing anything");
    assert.equal(collector.view().freshness.cycle, 11, "cycle counter is outside the content");
  });

  test("manual cycles with an unchanged state also produce nothing", async () => {
    const { collector, store } = setup([fake("git", () => gitData("a1")), fake("ailog", () => logData(2))]);
    await collector.runCycle("start");
    for (let i = 0; i < 10; i++) {
      time.t += 6_000;
      await collector.runCycle("manual");
    }
    assert.equal(store.current.revision, 1);
    assert.deepEqual(store.events, []);
  });

  test("a new log entry produces exactly one revision and one event, repeating produces nothing more", async () => {
    let count = 2;
    const { collector, store } = setup([fake("git", () => gitData("a1")), fake("ailog", () => logData(count))]);
    await collector.runCycle("start");
    count = 3;
    time.t += 30_000;
    await collector.runCycle("timer");
    assert.equal(store.current.revision, 2);
    assert.deepEqual(store.events.map((e) => e.id), ["ailog:id-3"]);
    for (let i = 0; i < 5; i++) {
      time.t += 30_000;
      await collector.runCycle("timer");
    }
    assert.equal(store.current.revision, 2);
    assert.equal(store.events.length, 1);
  });
});

describe("Restart with stored state (R-51-04)", () => {
  test("until the first own fetch all sources count as stale, afterwards fresh again", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-restart-"));
    dirs.push(dir);
    const adapter = { id: "local", run: async () => ({ data: { value: 1 } }) };
    const first = new SnapshotStore(dir);
    first.load();
    const before = new Collector({ adapters: [adapter], store: first, intervalS: 30, clock: () => new Date(T0) });
    await before.runCycle("start");
    const second = new SnapshotStore(dir);
    second.load();
    let now = T0 + 5000;
    const after = new Collector({ adapters: [adapter], store: second, intervalS: 30, clock: () => new Date(now) });
    const restored = after.view().freshness.sources.find((source) => source.id === "local");
    assert.equal(restored.status, "stale");
    assert.ok(restored.restored_from);
    now += 1000;
    await after.runCycle("start");
    assert.equal(after.view().freshness.sources.find((source) => source.id === "local").status, "fresh");
  });
});

describe("refresh() returns the cycle promise", () => {
  test("an accepted fetch returns `done`, which resolves after the cycle with the new cycle number", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-refresh-done-"));
    dirs.push(dir);
    const store = new SnapshotStore(dir);
    store.load();
    const collector = new Collector({ adapters: [{ id: "local", run: async () => ({ data: { value: 1 } }) }], store, intervalS: 30, clock: () => new Date(T0) });
    const { accepted, done } = collector.refresh();
    assert.equal(accepted, true);
    const cycle = await done;
    assert.equal(cycle.cycle, 1);
    assert.equal(collector.health().cycle, 1);
  });
});

describe("Tick with read duration (review #14)", () => {
  test("a source with 100 ms read duration is read in every 30 s cycle", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-grid-"));
    dirs.push(dir);
    const store = new SnapshotStore(dir);
    store.load();
    let now = T0;
    const calls = [];
    const adapter = {
      id: "slow",
      run: async () => {
        calls.push(now - T0);
        now += 100;
        return { data: { n: calls.length } };
      },
    };
    const collector = new Collector({ adapters: [adapter], store, intervalS: 30, clock: () => new Date(now) });
    collector.nextCycleAt = T0;
    for (let second = 0; second <= 120; second += 1) {
      now = Math.max(now, T0 + second * 1000);
      await collector.tick();
    }
    assert.deepEqual(calls, [0, 30000, 60000, 90000, 120000]);
  });
});

describe("Rate limit holds for a manual refresh (independent review 2026-10-25, M1)", () => {
  test("after a 429 with Retry-After, refresh() does not call the source before the time has passed", async () => {
    const dir = mkdtempSync(join(tmpdir(), "mcr-retry-"));
    try {
      const time = { t: Date.UTC(2026, 9, 25, 12) };
      let calls = 0;
      const adapter = { id: "gitea", run: async () => { calls += 1; throw Object.assign(new Error("HTTP 429"), { code: "RATE_LIMIT", retryAfterS: 120, expose: true }); } };
      const store = new SnapshotStore(dir);
      store.load();
      const collector = new Collector({ adapters: [adapter], store, intervalS: 30, clock: () => new Date(time.t) });
      await collector.runCycle("start");
      assert.equal(calls, 1);
      time.t += 10_000;
      await collector.refresh().done;
      assert.equal(calls, 1, "manual refresh during Retry-After");
      time.t += 120_000;
      await collector.refresh().done;
      assert.equal(calls, 2);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Per-source interval and stale time limit (issue 2752)", () => {
  test("an adapter with its own intervalS is fetched on its own cadence and reports interval_s", async () => {
    const git = fake("git", () => gitData("a1"));
    const stats = fake("stats", () => ({ data: { lines: ["ok"], truncated: false } }), { outsideBudget: true, intervalS: 300 });
    const { collector } = setup([git, stats], { intervalS: 30, timeouts: { git: 15_000, stats: 120_000 } });
    await collector.runCycle("start");
    await collector.whenIdle();
    assert.equal(git.calls, 1);
    assert.equal(stats.calls, 1);
    assert.equal(sourceOf(collector, "git").interval_s, 30);
    assert.equal(sourceOf(collector, "stats").interval_s, 300);

    for (let s = 30; s <= 270; s += 30) {
      time.t = T0 + s * 1000;
      await collector.runCycle("timer");
      await collector.whenIdle();
    }
    assert.equal(git.calls, 10);
    assert.equal(stats.calls, 1, "not due before 300 s");

    time.t = T0 + 300_000;
    await collector.runCycle("timer");
    await collector.whenIdle();
    assert.equal(git.calls, 11);
    assert.equal(stats.calls, 2, "due at 300 s");
  });

  test("stale threshold uses each source's interval and time limit", async () => {
    const git = fake("git", () => gitData("a1"));
    const stats = fake("stats", () => ({ data: { lines: ["ok"], truncated: false } }), { outsideBudget: true, intervalS: 300 });
    const { collector } = setup([git, stats], { intervalS: 30, timeouts: { git: 15_000, stats: 120_000 } });
    await collector.runCycle("start");
    await collector.whenIdle();
    collector.nextCycleAt = T0 + 20 * 60_000;

    time.t = T0 + 74_000;
    await collector.tick();
    assert.equal(sourceOf(collector, "git").status, "fresh");
    assert.equal(sourceOf(collector, "stats").status, "fresh");

    time.t = T0 + 75_000;
    await collector.tick();
    assert.equal(sourceOf(collector, "git").status, "stale");
    assert.equal(sourceOf(collector, "stats").status, "fresh");

    time.t = T0 + 719_000;
    await collector.tick();
    assert.equal(sourceOf(collector, "stats").status, "fresh");

    time.t = T0 + 720_000;
    await collector.tick();
    assert.equal(sourceOf(collector, "stats").status, "stale");
  });

  test("two failures in a row make a source with a long interval and time limit stale", async () => {
    let failing = false;
    const stats = fake("stats", () => {
      if (failing) throw boom("EXIT");
      return { data: { lines: ["ok"], truncated: false } };
    }, { outsideBudget: true, intervalS: 300 });
    const { collector } = setup([stats], { intervalS: 30, timeouts: { stats: 120_000 } });
    await collector.runCycle("start");
    await collector.whenIdle();
    failing = true;

    time.t = T0 + 10_000;
    await collector.runCycle("manual");
    await collector.whenIdle();
    assert.equal(sourceOf(collector, "stats").failures, 1);
    assert.equal(sourceOf(collector, "stats").status, "fresh");

    time.t = T0 + 20_000;
    await collector.runCycle("manual");
    await collector.whenIdle();
    assert.equal(sourceOf(collector, "stats").failures, 2);
    assert.equal(sourceOf(collector, "stats").status, "stale");
  });
});

describe("Source event reasons in deriveEvents (issue 2770)", () => {
  test("a source that becomes stale with an error carries its message and keeps its event id", () => {
    const state = new SourceState("git", 30);
    const states = new Map([["git", state]]);
    const previous = new Map();
    state.recordSuccess({ data: { head: "a1" } }, new Date(T0));
    assert.deepEqual(deriveEvents(states, new Date(T0), previous), []);

    state.recordFailure(sourceError("TIMEOUT", "git failed (TIMEOUT)"), new Date(T0 + 30_000));
    const failedAt = new Date(T0 + 60_000);
    state.recordFailure(sourceError("TIMEOUT", "git failed (TIMEOUT)"), failedAt);

    const events = deriveEvents(states, failedAt, previous);
    assert.equal(events.length, 1);
    assert.equal(events[0].id, `source:git:fresh>stale:${failedAt.toISOString()}`);
    assert.equal(events[0].kind, "source");
    assert.equal(events[0].title, "Source git: fresh → stale: git failed (TIMEOUT)");
  });

  test("a source that becomes unavailable with an error also carries its message", () => {
    const state = new SourceState("gitea", 30);
    const states = new Map([["gitea", state]]);
    const previous = new Map();
    assert.deepEqual(deriveEvents(states, new Date(T0), previous), []);

    const failedAt = new Date(T0 + 5_000);
    state.recordFailure(sourceError("NETWORK", "Gitea /issues: not reachable"), failedAt);

    const events = deriveEvents(states, failedAt, previous);
    assert.equal(events.length, 1);
    assert.equal(events[0].id, `source:gitea:unknown>unavailable:${failedAt.toISOString()}`);
    assert.equal(events[0].title, "Source gitea: unknown → unavailable: Gitea /issues: not reachable");
  });

  test("a source that becomes fresh does not carry an error message, and stale without error has no suffix", () => {
    const state = new SourceState("git", 30);
    const states = new Map([["git", state]]);
    const previous = new Map();
    state.recordSuccess({ data: { head: "a1" } }, new Date(T0));
    deriveEvents(states, new Date(T0), previous);

    // Aging to stale without any error leaves the title without a suffix.
    const agedAt = new Date(T0 + 60_000);
    const aged = deriveEvents(states, agedAt, previous);
    assert.equal(aged.length, 1);
    assert.equal(aged[0].title, "Source git: fresh → stale");

    // Recovery to fresh does not carry an error message even when a single later failure leaves state.error set.
    state.recordSuccess({ data: { head: "a2" } }, new Date(T0 + 70_000));
    state.recordFailure(sourceError("TIMEOUT", "should not appear"), new Date(T0 + 71_000));
    const recovered = deriveEvents(states, new Date(T0 + 71_000), previous);
    assert.equal(recovered.length, 1);
    assert.equal(recovered[0].title, "Source git: stale → fresh");
  });

  test("a long error message is cut to 160 characters", () => {
    const state = new SourceState("git", 30);
    const states = new Map([["git", state]]);
    const previous = new Map();
    state.recordSuccess({ data: { head: "a1" } }, new Date(T0));
    deriveEvents(states, new Date(T0), previous);

    const longMessage = "x".repeat(250);
    state.recordFailure(sourceError("ERROR", longMessage), new Date(T0 + 30_000));
    const failedAt = new Date(T0 + 60_000);
    state.recordFailure(sourceError("ERROR", longMessage), failedAt);

    const events = deriveEvents(states, failedAt, previous);
    const prefix = "Source git: fresh → stale: ";
    assert.equal(events.length, 1);
    assert.equal(events[0].title.startsWith(prefix), true);
    assert.equal(events[0].title.slice(prefix.length), "x".repeat(160));
    assert.equal(events[0].title.slice(prefix.length).length, 160);
  });
});
