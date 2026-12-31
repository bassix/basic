// Tests for the task API of the workbench (issue #121, plan/50-control-room/54-workbench.md, R-54-01, AK-54-01): body
// validation, Origin protection and the routes on top of a runner with stubs; the issue check against Gitea.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { createHandler } from "../http.mjs";
import { ConfigError, loadConfig } from "../config.mjs";
import { createShutdown, createWorkbenchWiring } from "../main.mjs";
import { createTaskRoutes, validateTask } from "../routes/tasks.mjs";
import { issueChecker } from "../workbench/index.mjs";
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { startProcess } from "../workbench/process.mjs";
import { createTaskRunner } from "../workbench/tasks.mjs";
import { SnapshotStore } from "../store.mjs";
import { harness, ok } from "./helpers/tasks.mjs";

describe("Task body (R-54-01)", () => {
  test("valid input passes, Ollama is the default agent", () => {
    assert.deepEqual(validateTask({ issue: 70, title: " Fix ", prompt: "x" }).task, { issue: 70, title: "Fix", prompt: "x", agent: "ollama" });
  });
  test("unknown fields, agents and invalid values are refused", () => {
    for (const body of [null, [], { ...ok, extra: 1 }, { ...ok, issue: "70" }, { ...ok, issue: 0 }, { ...ok, title: "" }, { ...ok, title: "a\nb" }, { ...ok, title: "x".repeat(121) }, { ...ok, prompt: "x".repeat(16001) }, { ...ok, prompt: "a\u0000b" }, { ...ok, agent: "bash" }, { ...ok, agent: "__proto__" }]) {
      assert.ok(validateTask(body).error, JSON.stringify(body));
    }
  });
});

describe("Task API (R-54-01, AK-54-01)", () => {
  let server;
  let port;
  let state;
  const call = (method, path, body, headers = {}) =>
    new Promise((resolve, reject) => {
      const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
      const req = request({ host: "127.0.0.1", port, method, path, agent: false, headers: { host: `127.0.0.1:${port}`, connection: "close", ...headers } }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      });
      req.on("error", reject);
      req.end(payload);
    });
  const own = () => ({ origin: `http://127.0.0.1:${port}`, "x-mcr-request": "1", "content-type": "application/json" });

  before(async () => {
    state = harness({ hold: true });
    server = createServer((req, res) => handler(req, res));
    let handler = () => {};
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
    handler = createHandler({ collector: { store: {}, health: () => ({}), view: () => ({}) }, frontendDir: tmpdir(), port, tasks: createTaskRoutes({ runner: state.runner }) });
  });
  after(() => server.close());

  test("a foreign Origin, a missing header or a wrong type create nothing", async () => {
    assert.equal((await call("POST", "/api/tasks", ok, { ...own(), origin: "http://evil.test" })).status, 403);
    assert.equal((await call("POST", "/api/tasks", ok, { ...own(), "x-mcr-request": "0" })).status, 403);
    assert.equal((await call("POST", "/api/tasks", ok, { ...own(), "content-type": "text/plain" })).status, 415);
    assert.equal((await call("POST", "/api/tasks", "x".repeat(40000), own())).status, 413);
    assert.equal((await call("POST", "/api/tasks", "{", own())).status, 400);
    assert.equal((await call("POST", "/api/tasks", { ...ok, agent: "bash" }, own())).status, 400);
    assert.equal(state.calls.worktrees.length, 0);
  });

  test("start, list, detail and cancel", async () => {
    const created = await call("POST", "/api/tasks", ok, own());
    assert.deepEqual([created.status, created.body.task.state], [201, "running"]);
    assert.equal((await call("GET", "/api/tasks")).body.tasks.length, 1);
    assert.equal((await call("GET", "/api/tasks/abcd1234")).body.task.prompt, ok.prompt);
    assert.equal((await call("GET", "/api/tasks/zzzz9999")).status, 404);
    assert.equal((await call("POST", "/api/tasks/abcd1234/cancel", undefined, { origin: "http://evil.test" })).status, 403);
    assert.equal((await call("POST", "/api/tasks/abcd1234/cancel", undefined, own())).status, 202);
    await state.runner.idle();
    assert.equal((await call("GET", "/api/tasks/abcd1234")).body.task.state, "cancelled");
  });

  test("the rules come from the runner configuration, without tokens or paths", async () => {
    const { status, body } = await call("GET", "/api/workbench/rules");
    assert.equal(status, 200);
    assert.deepEqual(body.agents.map((agent) => [agent.id, agent.default, agent.read, agent.push]), [["ollama", true, "worktree only", false], ["codex", false, "whole file system as the service user", false], ["claude", false, "worktree only", false]]);
    assert.deepEqual([body.limits, body.guideline], [{ minutes: 30, output_mib: 1, concurrency: 1 }, { lines: 300, hours: 2 }]);
    assert.equal(/TOKEN|\/Users\/|localhost/.test(JSON.stringify(body)), false);
    assert.equal((await call("POST", "/api/workbench/rules", {}, own())).status, 405);
  });

  test("a pull request needs the exact Origin and a work token", async () => {
    assert.equal((await call("POST", "/api/tasks/abcd1234/pull", undefined, { origin: "http://evil.test" })).status, 403);
    assert.equal((await call("POST", "/api/tasks/abcd1234/pull", undefined, own())).status, 503);
  });

  test("after shutdown began every start is refused with 503", async () => {
    await state.runner.shutdown();
    assert.equal((await call("POST", "/api/tasks", ok, own())).status, 503);
  });
});

describe("Issue check (R-54-02)", () => {
  const gitea = (fetchImpl, token = "read-token") => issueChecker(Object.defineProperty({ url: "https://git.example.test", owner: "o", repo: "r" }, "token", { value: token }), fetchImpl);
  const reply = (status, body) => async () => new Response(JSON.stringify(body), { status });
  test("open issue, closed issue, pull request and missing issue", async () => {
    assert.equal(await gitea(reply(200, { state: "open" }))(70), "open");
    assert.equal(await gitea(reply(200, { state: "closed" }))(70), "closed");
    assert.equal(await gitea(reply(200, { state: "open", pull_request: {} }))(70), "closed");
    assert.equal(await gitea(reply(404, {}))(70), "missing");
  });
  test("without a token or with Gitea down a start is refused with 503", async () => {
    await assert.rejects(gitea(reply(200, {}), null)(70), (error) => error.status === 503);
    await assert.rejects(gitea(reply(500, {}))(70), (error) => error.status === 503);
  });
});

describe("Shutdown with a running agent (R-54-05, AK of #121)", () => {
  test("a running agent process ends on shutdown and its task is stored as cancelled", async (t) => {
    const root = mkdtempSync(join(tmpdir(), "mcr-wb-stop-"));
    const store = new SnapshotStore(join(root, "var"));
    store.load();
    const runner = createTaskRunner({
      store,
      root,
      issueState: async () => "open",
      worktrees: { create: async (id) => mkdirSync(join(root, ".cache", "worktrees", `wb-${id}`), { recursive: true }), changedFiles: async () => [] },
      // The real process start with a stand-in command that would run for a minute.
      startProcess: (spec) => {
        return startProcess({ ...spec, command: process.execPath, args: ["-e", "setTimeout(() => {}, 60000); // wb-stop-probe"] });
      },
      redact: (text) => ({ text, withheld: null }),
      makeId: () => "stop0001",
    });
    t.after(async () => { await runner.shutdown(); store.close(); rmSync(root, { recursive: true, force: true }); });
    await runner.start(ok);
    const running = () => execFileSync("pgrep", ["-f", "wb-stop-probe"], { encoding: "utf8" }).trim();
    assert.ok(running(), "the agent process runs");
    await runner.shutdown();
    assert.equal(runner.get("stop0001").state, "cancelled");
    // The process table may list the ended process for a moment; it must be gone within two seconds.
    const gone = async () => {
      for (let i = 0; i < 20; i++) {
        try {
          running();
        } catch {
          return true;
        }
        await new Promise((resolve) => setTimeout(resolve, 100));
      }
      return false;
    };
    assert.equal(await gone(), true, "pgrep finds no process any more");
    store.close();
    rmSync(root, { recursive: true, force: true });
  });
});

describe("Workbench switch configuration (MCR_WORKBENCH, #2302)", () => {
  test("unset or empty disables the workbench, 1 enables it, and empty env overrides .env", (t) => {
    const root = mkdtempSync(join(tmpdir(), "mcr-wb-cfg-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    assert.equal(loadConfig({ env: { MCR_PROJECT_ROOT: root } }).workbenchEnabled, false);
    assert.equal(loadConfig({ env: { MCR_PROJECT_ROOT: root, MCR_WORKBENCH: "" } }).workbenchEnabled, false);
    assert.equal(loadConfig({ env: { MCR_PROJECT_ROOT: root, MCR_WORKBENCH: "1" } }).workbenchEnabled, true);
    writeFileSync(join(root, ".env"), "MCR_WORKBENCH=1\n");
    assert.equal(loadConfig({ env: { MCR_PROJECT_ROOT: root } }).workbenchEnabled, true);
    assert.equal(loadConfig({ env: { MCR_PROJECT_ROOT: root, MCR_WORKBENCH: "" } }).workbenchEnabled, false);
  });

  test("invalid MCR_WORKBENCH values are refused with ConfigError", (t) => {
    const root = mkdtempSync(join(tmpdir(), "mcr-wb-cfg-bad-"));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    for (const value of ["true", "0", "yes", "false", "on", "2"]) {
      assert.throws(() => loadConfig({ env: { MCR_PROJECT_ROOT: root, MCR_WORKBENCH: value } }), (error) => error instanceof ConfigError && /MCR_WORKBENCH/.test(error.message), JSON.stringify(value));
    }
    writeFileSync(join(root, ".env"), "MCR_WORKBENCH=true\n");
    assert.throws(() => loadConfig({ env: { MCR_PROJECT_ROOT: root } }), (error) => error instanceof ConfigError && /MCR_WORKBENCH/.test(error.message));
  });
});

describe("Workbench switch wiring (#2302)", () => {
  async function start(tasks) {
    let handler = () => {};
    const server = createServer((req, res) => handler(req, res));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    handler = createHandler({ collector: { store: {}, health: () => ({}), view: () => ({}) }, frontendDir: tmpdir(), port, tasks });
    const call = (method, path, body, headers = {}) =>
      new Promise((resolve, reject) => {
        const payload = body === undefined ? undefined : typeof body === "string" ? body : JSON.stringify(body);
        const req = request({ host: "127.0.0.1", port, method, path, agent: false, headers: { host: `127.0.0.1:${port}`, connection: "close", ...headers } }, (res) => {
          const chunks = [];
          res.on("data", (chunk) => chunks.push(chunk));
          res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
        });
        req.on("error", reject);
        req.end(payload);
      });
    const own = () => ({ origin: `http://127.0.0.1:${port}`, "x-mcr-request": "1", "content-type": "application/json" });
    return { call, own, close: () => new Promise((resolve) => server.close(resolve)) };
  }

  test("with the switch off, no workbench is created and every task route answers 404 without touching the runner or body", async () => {
    let created = 0;
    const wired = createWorkbenchWiring({
      config: { workbenchEnabled: false },
      store: null,
      redact: () => {},
      create: () => {
        created += 1;
        assert.fail("createWorkbench must not be called when disabled");
      },
    });
    assert.equal(created, 0);
    assert.equal(wired.workbench, null);
    assert.equal(wired.tasks.enabled, false);
    assert.deepEqual(await wired.tasks.handle("POST", "/api/tasks", () => assert.fail("body must not be parsed")), { status: 404, body: { error: "Unknown endpoint" } });

    const failingRunner = new Proxy({}, { get: (_target, prop) => () => assert.fail(`runner.${String(prop)} must not be called`) });
    for (const tasks of [wired.tasks, createTaskRoutes({ runner: failingRunner, enabled: false })]) {
      const api = await start(tasks);
      try {
        const cases = [
          ["GET", "/api/tasks", undefined, {}],
          ["POST", "/api/tasks", ok, api.own()],
          ["POST", "/api/tasks", "{invalid", { ...api.own(), "content-type": "text/plain" }],
          ["POST", "/api/tasks", ok, {}],
          ["GET", "/api/workbench/rules", undefined, {}],
          ["POST", "/api/workbench/rules", {}, api.own()],
          ["GET", "/api/tasks/abcd1234", undefined, {}],
          ["POST", "/api/tasks/abcd1234/cancel", undefined, api.own()],
          ["POST", "/api/tasks/abcd1234/cancel", undefined, {}],
          ["POST", "/api/tasks/abcd1234/pull", undefined, api.own()],
          ["POST", "/api/tasks/abcd1234/pull", undefined, {}],
        ];
        for (const [method, path, body, headers] of cases) {
          const res = await api.call(method, path, body, headers);
          assert.equal(res.status, 404, `${method} ${path}`);
          assert.deepEqual(res.body, { error: "Unknown endpoint" }, `${method} ${path}`);
        }
      } finally {
        await api.close();
      }
    }
  });

  test("with the switch on, createWorkbench is called and every task route reaches the runner", async () => {
    const seen = [];
    const sample = { id: "abcd1234", state: "running" };
    const stub = {
      list: () => (seen.push("list"), [sample]),
      start: async (task) => (seen.push("start"), { ...sample, title: task.title }),
      get: (id) => (seen.push("get"), { ...sample, id }),
      cancel: (id) => (seen.push("cancel"), { ...sample, id, state: "cancelled" }),
      pull: async (id) => (seen.push("pull"), { ...sample, id, pull: { number: 1, url: null } }),
    };
    let created = 0;
    const wired = createWorkbenchWiring({
      config: { workbenchEnabled: true },
      store: null,
      redact: () => {},
      create: () => ((created += 1), stub),
    });
    assert.equal(created, 1);
    assert.equal(wired.workbench, stub);
    assert.equal(wired.tasks.enabled, true);

    const api = await start(wired.tasks);
    try {
      assert.equal((await api.call("GET", "/api/workbench/rules")).status, 200);
      assert.equal((await api.call("GET", "/api/tasks")).status, 200);
      assert.equal((await api.call("POST", "/api/tasks", ok, api.own())).status, 201);
      assert.equal((await api.call("GET", "/api/tasks/abcd1234")).status, 200);
      assert.equal((await api.call("POST", "/api/tasks/abcd1234/cancel", undefined, api.own())).status, 202);
      assert.equal((await api.call("POST", "/api/tasks/abcd1234/pull", undefined, api.own())).status, 201);
      assert.deepEqual(seen, ["list", "start", "get", "cancel", "pull"]);
    } finally {
      await api.close();
    }
  });

  test("shutdown completes cleanly without a workbench", async () => {
    let closedStore = false;
    let exitCode = null;
    const stop = createShutdown({
      server: { close: (done) => done(), closeAllConnections: () => {} },
      store: { close: () => { closedStore = true; } },
      workbench: null,
      collector: { stop: async () => {} },
      logHistory: { stop: async () => {} },
      tokenImporter: { stop: async () => {} },
    }, (code) => { exitCode = code; });
    await stop();
    assert.equal(closedStore, true);
    assert.equal(exitCode, 0);
  });
});
