import { test } from "node:test";
import assert from "node:assert/strict";
import { createQueryListController } from "../../frontend/scripts/lib/query-list-controller.js";

const row = (id, extra = {}) => ({ id, title: id, ...extra });
const result = ({ items = [], page = 1, size = 20, matching = items.length, total = matching, pages = Math.ceil(matching / size), extra = {} } = {}) => ({
  items, page, size, matching, total, pages,
  query: { q: "", sort: "updated", direction: "desc" },
  available: true,
  quality: { complete: true, omitted: 0, duplicates: 0 },
  ...extra,
});
const response = (data, status = 200) => new Response(JSON.stringify(data), { status, headers: { "content-type": "application/json" } });
const deferred = () => {
  let resolve;
  const promise = new Promise((done) => { resolve = done; });
  return { promise, resolve };
};

test("planning kinds and combined issue filters use the bounded same-origin list contract", async () => {
  const calls = [];
  const fetchImpl = async url => { calls.push(url); return response(result()); };
  const controller = createQueryListController({ kind: "issues", fetchImpl });
  await controller.setQuery({ milestone: "v1.1.0", label: "sprint:1" });
  await controller.activate();
  assert.equal(new URL(calls.at(-1), "http://preview.test").searchParams.get("label"), "sprint:1");
  assert.equal(new URL(calls.at(-1), "http://preview.test").searchParams.get("milestone"), "v1.1.0");
  controller.deactivate();
  for (const kind of ["sprints", "releases", "milestones", "runs"]) {
    const list = createQueryListController({ kind, fetchImpl });
    await list.activate();
    assert(calls.at(-1).startsWith(`/api/lists/${kind}?`));
    list.deactivate();
  }
});
const fakeTimers = () => {
  let next = 1;
  const timers = new Map();
  return {
    setTimer(callback, ms) { const id = next++; timers.set(id, { callback, ms }); return id; },
    clearTimer(id) { timers.delete(id); },
    run(ms) {
      const entry = [...timers].find(([, timer]) => timer.ms === ms);
      assert.ok(entry, `expected a ${ms} ms timer`);
      timers.delete(entry[0]);
      entry[1].callback();
    },
    pending() { return [...timers.values()].map(({ ms }) => ms); },
  };
};

test("defaults are fixed per kind, requests stay on the API path, and kinds are allowlisted", async () => {
  const calls = [];
  const fetchImpl = async (url) => { calls.push(url); return response(result()); };
  const issues = createQueryListController({ kind: "issues", fetchImpl });
  assert.deepEqual(issues.state, {
    query: { q: "", page: 1, size: 20, sort: "updated", direction: "desc", state: [] },
    result: null, pending: null, error: null, busy: false, active: false,
  });
  const signals = createQueryListController({ kind: "signals", fetchImpl });
  assert.deepEqual(signals.state.query, { q: "", page: 1, size: 20, sort: "updated", direction: "desc", category: "all", actor: "all", source: "all" });
  assert.throws(() => createQueryListController({ kind: "accounts" }), TypeError);
  await issues.activate();
  assert.equal(calls[0], "/api/lists/issues?q=&page=1&size=20&sort=updated&direction=desc");
  issues.deactivate();
});

test("search changes debounce, encode query values and repeat state filters; filters reset page unless supplied", async () => {
  const timers = fakeTimers(), calls = [];
  const controller = createQueryListController({ kind: "issues", fetchImpl: async (url) => {
    calls.push(url);
    return response(result());
  }, setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  await controller.activate();

  const replaced = controller.setQuery({ q: "discarded", page: 4 }, { debounce: true });
  const search = controller.setQuery({ q: "A & B", state: ["open", "closed"] }, { debounce: true });
  assert.deepEqual(timers.pending(), [250]);
  timers.run(250);
  await search;
  await replaced;
  assert.equal(calls.length, 2, "the replaced debounce does not fetch");
  const url = new URL(calls[1], "http://localhost");
  assert.equal(url.pathname, "/api/lists/issues");
  assert.equal(url.searchParams.get("q"), "A & B");
  assert.deepEqual(url.searchParams.getAll("state"), ["open", "closed"]);
  assert.equal(url.searchParams.get("page"), "1");

  await controller.setQuery({ page: 3 });
  assert.equal(new URL(calls[2], "http://localhost").searchParams.get("page"), "3");
  controller.deactivate();
});

test("out-of-order responses cannot overwrite a newer query", async () => {
  const requests = [];
  const fetchImpl = (url, options) => {
    const pending = deferred();
    requests.push({ url, options, ...pending });
    return pending.promise;
  };
  const controller = createQueryListController({ kind: "issues", fetchImpl });
  const firstLoad = controller.activate();
  assert.equal(requests.length, 1);
  const secondLoad = controller.setQuery({ q: "new" });
  assert.equal(requests.length, 2);
  requests[1].resolve(response(result({ items: [row("new")] })));
  await secondLoad;
  assert.equal(controller.state.result.items[0].id, "new");
  requests[0].resolve(response(result({ items: [row("old")] })));
  await firstLoad;
  await Promise.resolve();
  assert.equal(controller.state.result.items[0].id, "new");
  assert.equal(requests[0].options.signal.aborted, true);
  controller.deactivate();
});

test("deactivation aborts and invalidates a request; inactive refresh does not fetch", async () => {
  const pending = deferred();
  let calls = 0, signal;
  const controller = createQueryListController({ kind: "pulls", fetchImpl: (_url, options) => {
    calls += 1;
    signal = options.signal;
    return pending.promise;
  } });
  const loading = controller.activate();
  controller.deactivate();
  await loading;
  await controller.refresh();
  pending.resolve(response(result({ items: [row("late")] })));
  await Promise.resolve();
  assert.equal(calls, 1);
  assert.equal(signal.aborted, true);
  assert.equal(controller.state.result, null);
  assert.deepEqual(controller.state.query.state, []);
});

test("refresh buffers changed results until explicit apply and adopts the clamped page", async () => {
  const replies = [
    result({ items: [row("old")], page: 2, matching: 25, total: 25, pages: 2 }),
    result({ items: [row("new")], page: 1, matching: 5, total: 5, pages: 1 }),
  ];
  const controller = createQueryListController({ kind: "signals", fetchImpl: async () => response(replies.shift()) });
  await controller.activate();
  assert.equal(controller.state.query.page, 2);
  const visible = controller.state.result;
  await controller.refresh();
  assert.strictEqual(controller.state.result, visible);
  assert.equal(controller.state.result.items[0].id, "old");
  assert.equal(controller.state.pending.items[0].id, "new");
  assert.equal(controller.state.query.page, 2);
  assert.equal(controller.applyPending(), true);
  assert.equal(controller.state.result.items[0].id, "new");
  assert.equal(controller.state.query.page, 1);
  assert.equal(controller.state.pending, null);
  controller.deactivate();
});

test("timeout settles even when fetch ignores abort", async () => {
  const timers = fakeTimers();
  let signal;
  const controller = createQueryListController({ kind: "signals", fetchImpl: (_url, options) => {
    signal = options.signal;
    return new Promise(() => {});
  }, setTimer: timers.setTimer, clearTimer: timers.clearTimer });
  const loading = controller.activate();
  timers.run(8000);
  await loading;
  assert.equal(signal.aborted, true);
  assert.equal(controller.state.busy, false);
  assert.equal(controller.state.error, "List request timed out");
  assert.equal(controller.state.result, null);
});

test("HTTP errors retain visible data and expose only a fixed message", async () => {
  let calls = 0;
  const controller = createQueryListController({ kind: "issues", fetchImpl: async () => {
    calls += 1;
    return calls === 1 ? response(result({ items: [row("visible")] })) : new Response("private response text", { status: 503 });
  } });
  await controller.activate();
  const visible = controller.state.result;
  await controller.refresh();
  assert.strictEqual(controller.state.result, visible);
  assert.equal(controller.state.result.items[0].id, "visible");
  assert.equal(controller.state.error, "List request failed");
  assert.equal(controller.state.error.includes("private response text"), false);
  controller.deactivate();
});

test("a revision received during loading is fetched once and held for the reader", async () => {
  const first = deferred(), next = deferred(), settled = deferred();
  let requests = 0;
  const list = createQueryListController({
    kind: "issues",
    fetchImpl: () => (++requests === 1 ? first : next).promise,
    notify: state => { if (!state.busy && state.pending) settled.resolve(); },
  });
  const initial = list.activate();
  await list.refresh(8);
  await list.refresh(9);
  assert.equal(requests, 1);
  first.resolve(response(result({ extra: { revision: 7 } })));
  await initial;
  assert.equal(requests, 2);
  await list.refresh(9);
  next.resolve(response(result({ extra: { revision: 9 } })));
  await settled.promise;
  assert.equal(requests, 2);
  assert.equal(list.state.result.revision, 7);
  assert.equal(list.state.pending.revision, 9);
  list.deactivate();
});
