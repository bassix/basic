// Tests for the UI data store (AK-51-04, AK-51-05, R-51-11): fetches, ETag, visibility, backoff, shared fetches.
// Fetch, document, timers and clock are fakes; there is neither a browser nor a network.
import { beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createDataStore } from "../../frontend/scripts/data-store.js";

let clock;
let calls;
let queue;
let timers;
let doc;
let store;

function body(revision, cycle = 1) {
  return { revision, freshness: { cycle, sources: [] }, snapshot: { revision, marker: `r${revision}` } };
}

function summaryBody(revision, cycle = 1) {
  return { revision, published_at: `p${revision}`, freshness: { cycle, sources: [] }, summary: { project: `p${revision}` } };
}

const okResponse = (payload, etag) => ({ status: 200, ok: true, json: async () => payload, headers: { get: (name) => (name.toLowerCase() === "etag" ? etag : null) } });
const notModified = () => ({ status: 304, ok: false, json: async () => ({}), headers: { get: () => null } });
const failed = (status = 500) => ({ status, ok: false, json: async () => ({}), headers: { get: () => null } });

// fetchImpl takes the next response from the queue; a function may also throw or wait for something.
async function fetchImpl(url, options = {}) {
  calls.push({ url, options });
  const next = queue.length > 0 ? queue.shift() : okResponse(body(1), '"r1-c1"');
  return typeof next === "function" ? next() : next;
}

const setTimer = (fn, delay) => {
  const timer = { fn, delay, cleared: false, fired: false };
  timers.push(timer);
  return timer;
};
const clearTimer = (timer) => {
  if (timer) timer.cleared = true;
};
const active = () => timers.filter((timer) => !timer.cleared && !timer.fired);
async function fire(timer) {
  timer.fired = true;
  return timer.fn();
}

function makeDoc() {
  const listeners = new Map();
  return {
    visibilityState: "visible",
    listeners,
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name, fn) => {
      if (listeners.get(name) === fn) listeners.delete(name);
    },
    // onVisibility returns no promise; one pass of the event loop lets the triggered fetch finish.
    async emit(name) {
      await listeners.get(name)?.();
      await new Promise((resolve) => setImmediate(resolve));
    },
  };
}

const gets = () => calls.filter((call) => call.url === "/api/snapshot");

beforeEach(() => {
  clock = 1_000_000;
  calls = [];
  queue = [];
  timers = [];
  doc = makeDoc();
  store = createDataStore({ fetchImpl, doc, setTimer, clearTimer, now: () => clock });
});

describe("Fetch and tick", () => {
  test("start() fetches /api/snapshot exactly once and fills the state", async () => {
    queue.push(okResponse(body(3, 7), '"r3-c7"'));
    await store.start();
    assert.equal(calls.length, 1);
    assert.equal(calls[0].url, "/api/snapshot");
    assert.equal(calls[0].options.cache, "no-store");
    assert.equal(store.state.revision, 3);
    assert.equal(store.state.snapshot.marker, "r3");
    assert.equal(store.state.summary, null);
    assert.equal(store.state.freshness.cycle, 7);
    assert.equal(store.state.apiError, null);
    assert.equal(store.state.fetches, 1);
    assert.equal(store.state.lastOkAt, clock);
  });

  test("after pollMs the next fetch is scheduled and executed", async () => {
    await store.start();
    const pending = active();
    assert.equal(pending.length, 1);
    assert.equal(pending[0].delay, 10000);
    clock += 10000;
    await fire(pending[0]);
    assert.equal(gets().length, 2);
    assert.equal(active().length, 1, "afterwards another fetch is scheduled");
    assert.equal(active()[0].delay, 10000);
  });

  test("pollMs is configurable", async () => {
    store = createDataStore({ fetchImpl, doc, setTimer, clearTimer, now: () => clock, pollMs: 250 });
    await store.start();
    assert.equal(active()[0].delay, 250);
  });

  test("the second fetch sends If-None-Match with the ETag; 304 keeps the state", async () => {
    queue.push(okResponse(body(1, 1), '"r1-c1"'), notModified());
    await store.start();
    assert.deepEqual(calls[0].options.headers, {});
    const first = store.state.snapshot;
    clock += 10000;
    await fire(active()[0]);
    assert.equal(calls[1].options.headers["If-None-Match"], '"r1-c1"');
    assert.strictEqual(store.state.snapshot, first);
    assert.equal(store.state.revision, 1);
    assert.equal(store.state.apiError, null);
    assert.equal(store.state.lastOkAt, clock, "304 counts as a successful fetch");
  });

  test("a new ETag replaces the state and is sent on the next fetch", async () => {
    queue.push(okResponse(body(1, 1), '"r1-c1"'), okResponse(body(2, 2), '"r2-c2"'), notModified());
    await store.start();
    clock += 10000;
    await fire(active()[0]);
    assert.equal(store.state.revision, 2);
    clock += 10000;
    await fire(active()[0]);
    assert.equal(calls[2].options.headers["If-None-Match"], '"r2-c2"');
    assert.equal(store.state.revision, 2);
  });

  test("subscribers are notified after every fetch; unsubscribed ones no longer", async () => {
    const seen = [];
    const unsubscribe = store.subscribe((state) => seen.push(state.revision));
    queue.push(okResponse(body(1), '"a"'), okResponse(body(2), '"b"'));
    await store.start();
    unsubscribe();
    clock += 10000;
    await fire(active()[0]);
    assert.deepEqual(seen, [1]);
  });
});

describe("Visibility (AK-51-04)", () => {
  test("hidden page: load('poll') does not fetch and schedules no timer", async () => {
    doc.visibilityState = "hidden";
    await store.start();
    await store.onVisibility();
    assert.equal(calls.length, 0);
    assert.equal(active().length, 0);
    assert.equal(store.state.fetches, 0);
    assert.equal(store.state.lastFetchAt, null);
  });

  test("a timer pending when the page is hidden is cleared", async () => {
    await store.start();
    assert.equal(active().length, 1);
    doc.visibilityState = "hidden";
    await doc.emit("visibilitychange");
    assert.equal(active().length, 0);
    assert.equal(calls.length, 1);
  });

  test("a timer that fires anyway does not fetch from a hidden tab", async () => {
    await store.start();
    const pending = active()[0];
    doc.visibilityState = "hidden";
    clock += 60000;
    await fire(pending);
    assert.equal(gets().length, 1);
    assert.equal(active().length, 0);
  });

  test("returning to the tab fetches the state immediately and resumes the tick", async () => {
    queue.push(okResponse(body(1), '"a"'), okResponse(body(2), '"b"'));
    await store.start();
    doc.visibilityState = "hidden";
    await doc.emit("visibilitychange");
    clock += 30000;
    doc.visibilityState = "visible";
    await doc.emit("visibilitychange");
    assert.equal(gets().length, 2);
    assert.equal(store.state.revision, 2);
    assert.equal(active().length, 1);
  });

  test("returning right after a fetch (under 2 s) fetches nothing, afterwards it does", async () => {
    await store.start();
    doc.visibilityState = "hidden";
    await doc.emit("visibilitychange");
    clock += 500;
    doc.visibilityState = "visible";
    await doc.emit("visibilitychange");
    assert.equal(gets().length, 1);
    doc.visibilityState = "hidden";
    await doc.emit("visibilitychange");
    clock += 2000;
    doc.visibilityState = "visible";
    await doc.emit("visibilitychange");
    assert.equal(gets().length, 2);
  });

  test("route change within 2 s of the last fetch does not fetch, from 2 s it does", async () => {
    await store.start();
    clock += 1999;
    await store.onRoute();
    assert.equal(gets().length, 1);
    clock += 1;
    await store.onRoute();
    assert.equal(gets().length, 2);
    await store.onRoute();
    assert.equal(gets().length, 2, "blocked again right afterwards");
  });

  test("route change from a hidden tab does not fetch", async () => {
    await store.start();
    doc.visibilityState = "hidden";
    clock += 60000;
    await store.onRoute();
    assert.equal(gets().length, 1);
  });

  test("stop() clears the timer and unregisters the observer", async () => {
    await store.start();
    assert.equal(doc.listeners.has("visibilitychange"), true);
    store.stop();
    assert.equal(active().length, 0);
    assert.equal(doc.listeners.has("visibilitychange"), false);
  });
});

describe("API outage (AK-51-05)", () => {
  test("error sets apiError, keeps the last state and keeps counting", async () => {
    queue.push(okResponse(body(4, 9), '"r4-c9"'), () => {
      throw new TypeError("Failed to fetch");
    });
    await store.start();
    const snapshot = store.state.snapshot;
    const freshness = store.state.freshness;
    clock += 10000;
    await fire(active()[0]);
    assert.equal(store.state.apiError, "Failed to fetch");
    assert.strictEqual(store.state.snapshot, snapshot);
    assert.strictEqual(store.state.freshness, freshness);
    assert.equal(store.state.revision, 4);
    assert.equal(store.state.lastOkAt, clock - 10000, "last success remains the yardstick for data age");
    assert.equal(store.state.lastFetchAt, clock);
  });

  test("error without a message yields the fallback text", async () => {
    queue.push(() => {
      throw Object.assign(new Error(""), {});
    });
    await store.start();
    assert.equal(store.state.apiError, "API unreachable");
  });

  test("HTTP error status counts as an error and keeps the state", async () => {
    queue.push(okResponse(body(1), '"a"'), failed(503));
    await store.start();
    clock += 10000;
    await fire(active()[0]);
    assert.match(store.state.apiError, /503/);
    assert.equal(store.state.revision, 1);
  });

  test("backoff doubles the wait time and is capped at 60000 ms; a success resets it", async () => {
    const down = () => {
      throw new TypeError("Failed to fetch");
    };
    queue.push(down, down, down, down, down);
    await store.start();
    const delays = [active()[0].delay];
    for (let i = 0; i < 4; i++) {
      clock += delays.at(-1);
      await fire(active()[0]);
      delays.push(active()[0].delay);
    }
    assert.deepEqual(delays, [20000, 40000, 60000, 60000, 60000]);
    queue.push(okResponse(body(5), '"r5"'));
    clock += 60000;
    await fire(active()[0]);
    assert.equal(store.state.apiError, null);
    assert.equal(active()[0].delay, 10000);
  });

  test("in the error case exactly one timer is always scheduled", async () => {
    queue.push(() => {
      throw new TypeError("x");
    });
    await store.start();
    assert.equal(active().length, 1);
  });

  test("subscribers learn about the error", async () => {
    const errors = [];
    store.subscribe((state) => errors.push(state.apiError));
    queue.push(okResponse(body(1), '"a"'), () => {
      throw new TypeError("weg");
    });
    await store.start();
    clock += 10000;
    await fire(active()[0]);
    assert.deepEqual(errors, [null, "weg"]);
  });
});

describe("manual refresh and shared fetches", () => {
  test("manualRefresh sends POST /api/refresh with X-MCR-Request: 1 and then fetches the snapshot", async () => {
    queue.push(okResponse({ accepted: true }), okResponse(body(2, 2), '"r2-c2"'));
    await store.manualRefresh();
    assert.equal(calls.length, 2);
    assert.equal(calls[0].url, "/api/refresh");
    assert.equal(calls[0].options.method, "POST");
    assert.equal(calls[0].options.headers["X-MCR-Request"], "1");
    assert.equal(calls[1].url, "/api/snapshot");
    assert.equal(store.state.revision, 2);
  });

  test("manualRefresh also fetches from a hidden tab and survives an error in the POST", async () => {
    doc.visibilityState = "hidden";
    queue.push(
      () => {
        throw new TypeError("POST failed");
      },
      okResponse(body(2), '"b"'),
    );
    await store.manualRefresh();
    assert.equal(gets().length, 1);
    assert.equal(store.state.revision, 2);
    assert.equal(store.state.apiError, null);
  });

  test("concurrent loads share one running fetch", async () => {
    let release;
    queue.push(
      () =>
        new Promise((resolve) => {
          release = () => resolve(okResponse(body(1), '"a"'));
        }),
    );
    const first = store.start();
    const second = store.onRoute();
    const third = store.onVisibility();
    await Promise.resolve();
    release();
    await Promise.all([first, second, third]);
    assert.equal(calls.length, 1);
    assert.equal(store.state.fetches, 1);
    assert.equal(store.state.revision, 1);
  });

  test("two direct load calls return the same promise; afterwards a new fetch is possible", async () => {
    let release;
    queue.push(
      () =>
        new Promise((resolve) => {
          release = () => resolve(okResponse(body(1), '"a"'));
        }),
    );
    const a = store.start();
    clock += 5000;
    const b = store.manualRefresh();
    await Promise.resolve();
    release();
    await Promise.all([a, b]);
    // manualRefresh sends a POST and joins the running fetch: at most one GET on the snapshot
    assert.equal(gets().length, 1);
    clock += 5000;
    await store.onRoute();
    assert.equal(gets().length, 2);
  });
});

describe("Return shortly after the last fetch (review #14)", () => {
  test("hiding and returning after 500 ms do not refetch, but resume the 10 s tick", async () => {
    await store.start();
    assert.equal(gets().length, 1);
    doc.visibilityState = "hidden";
    await doc.emit("visibilitychange");
    assert.equal(active().length, 0, "hidden: no tick");
    clock += 500;
    doc.visibilityState = "visible";
    await doc.emit("visibilitychange");
    assert.equal(gets().length, 1, "no new fetch so shortly afterwards");
    const pending = active();
    assert.equal(pending.length, 1, "the tick is running again");
    assert.equal(pending[0].delay, 10000);
    clock += 10000;
    await fire(pending[0]);
    assert.equal(gets().length, 2);
  });
});

describe("Time limit per request (R-51-11, second pre-review for round 5 of PR #14)", () => {
  const hang = () => new Promise(() => {});
  const tick = () => new Promise((resolve) => setImmediate(resolve));

  test("hanging snapshot fetch: after 8 s error with backoff, signal aborted, shared fetch released", async () => {
    queue.push(hang);
    const loading = store.start();
    await tick();
    const timeout = active().find((timer) => timer.delay === 8000);
    assert.ok(timeout, "Time limit timer missing");
    assert.equal(gets()[0].options.signal.aborted, false);
    await fire(timeout);
    await loading;
    assert.equal(gets()[0].options.signal.aborted, true);
    assert.match(store.state.apiError, /did not respond within 8 s/);
    assert.deepEqual(active().map((timer) => timer.delay), [20000], "only the backoff remains, no open time limit");
    // Route change is no longer blocked and starts a new fetch.
    clock += 3000;
    await store.onRoute();
    assert.equal(gets().length, 2);
    assert.equal(store.state.apiError, null);
  });

  test("hanging body (json) also runs into the time limit", async () => {
    queue.push({ status: 200, ok: true, json: hang, headers: { get: () => null } });
    const loading = store.start();
    await tick();
    await fire(active().find((timer) => timer.delay === 8000));
    await loading;
    assert.match(store.state.apiError, /did not respond within 8 s/);
  });

  test("tab return during a hanging fetch shares it, after the time limit the next trigger fetches anew", async () => {
    queue.push(hang);
    const loading = store.start();
    await tick();
    clock += 3000;
    doc.visibilityState = "hidden";
    await doc.emit("visibilitychange");
    doc.visibilityState = "visible";
    await doc.emit("visibilitychange");
    assert.equal(gets().length, 1, "no parallel fetch");
    await fire(active().find((timer) => timer.delay === 8000));
    await loading;
    clock += 3000;
    await doc.emit("visibilitychange");
    assert.equal(gets().length, 2);
  });

  test("hanging POST /api/refresh: aborted after 25 s, then the snapshot fetch follows", async () => {
    await store.start();
    queue.push(hang);
    clock += 3000;
    const refreshing = store.manualRefresh();
    await tick();
    const post = calls.find((call) => call.url === "/api/refresh");
    const timeout = active().find((timer) => timer.delay === 25000);
    assert.ok(timeout, "Time limit timer missing");
    await fire(timeout);
    await refreshing;
    assert.equal(post.options.signal.aborted, true);
    assert.equal(gets().length, 2);
    assert.equal(store.state.apiError, null);
  });

  test("normal response clears the time limit", async () => {
    await store.start();
    assert.deepEqual(active().map((timer) => timer.delay), [10000]);
  });
});

describe("Summary endpoint seam", () => {
  test("summary endpoint fetches only summary and leaves snapshot null", async () => {
    const summaryStore = createDataStore({ endpoint: "/api/summary", fetchImpl, doc, setTimer, clearTimer, now: () => clock });
    queue.push(okResponse(summaryBody(7, 3), '"summary-7"'));
    await summaryStore.start();
    assert.deepEqual(calls.map(({ url }) => url), ["/api/summary"]);
    assert.equal(summaryStore.state.snapshot, null);
    assert.deepEqual(summaryStore.state.summary, { project: "p7" });
    assert.equal(summaryStore.state.freshness.cycle, 3);
    assert.equal(summaryStore.state.revision, 7);
  });

  test("only the two fixed endpoints are accepted", () => {
    for (const endpoint of ["https://other.test/api/summary", "//other.test/api/snapshot", "/api/summary?secret=x", "/api/summary/extra"]) {
      assert.throws(() => createDataStore({ endpoint }), { name: "TypeError", message: "Unsupported data-store endpoint" });
    }
  });

  test("both endpoints pass through apiPath under the MCR proxy prefix", async () => {
    const previous = globalThis.location;
    globalThis.location = { pathname: "/mcr/index.html" };
    try {
      const summaryStore = createDataStore({ endpoint: "/api/summary", fetchImpl, doc, setTimer, clearTimer, now: () => clock });
      queue.push(okResponse(summaryBody(8), '"summary-8"'));
      await summaryStore.start();
      assert.equal(calls[0].url, "/mcr/api/summary");
      summaryStore.stop();

      const snapshotStore = createDataStore({ endpoint: "/api/snapshot", fetchImpl, doc, setTimer, clearTimer, now: () => clock });
      queue.push(okResponse(body(9), '"snapshot-9"'));
      await snapshotStore.start();
      assert.equal(calls[1].url, "/mcr/api/snapshot");
      snapshotStore.stop();
    } finally {
      if (previous === undefined) delete globalThis.location;
      else globalThis.location = previous;
    }
  });

  test("stop during an in-flight request may cache its response but cannot rearm polling", async () => {
    let release;
    queue.push(() => new Promise((resolve) => { release = () => resolve(okResponse(summaryBody(10), '"summary-10"')); }));
    const summaryStore = createDataStore({ endpoint: "/api/summary", fetchImpl, doc, setTimer, clearTimer, now: () => clock });
    const loading = summaryStore.start();
    await new Promise((resolve) => setImmediate(resolve));
    assert.equal(calls[0].url, "/api/summary");
    summaryStore.stop();
    release();
    await loading;
    assert.equal(summaryStore.state.revision, 10, "the completed response may update this instance's state");
    assert.equal(summaryStore.state.summary.project, "p10");
    assert.equal(active().length, 0);
    assert.equal(doc.listeners.has("visibilitychange"), false);
  });

  test("stopped route and visibility triggers do not fetch, and start resumes the same endpoint and cache", async () => {
    const summaryStore = createDataStore({ endpoint: "/api/summary", fetchImpl, doc, setTimer, clearTimer, now: () => clock });
    queue.push(okResponse(summaryBody(11), '"summary-11"'));
    await summaryStore.start();
    assert.equal(summaryStore.state.summary.project, "p11");
    summaryStore.stop();
    const fetches = calls.length;
    await summaryStore.onRoute();
    doc.visibilityState = "hidden";
    await summaryStore.onVisibility();
    doc.visibilityState = "visible";
    await doc.emit("visibilitychange");
    assert.equal(calls.length, fetches);
    assert.equal(active().length, 0);

    queue.push(okResponse(summaryBody(12), '"summary-12"'));
    await summaryStore.start();
    assert.equal(calls.at(-1).url, "/api/summary");
    assert.equal(calls.at(-1).options.headers["If-None-Match"], '"summary-11"');
    assert.equal(summaryStore.state.summary.project, "p12");
    assert.equal(summaryStore.state.snapshot, null);
    summaryStore.stop();
  });
});
