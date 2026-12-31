import { test } from "node:test";
import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { DatabaseSync } from "node:sqlite";
import { existsSync, lstatSync, mkdtempSync, readFileSync, readdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";
import { backupDatabase, restoreDatabase } from "../db-tool.mjs";
import { createTaskRunner } from "../workbench/tasks.mjs";
import { createRedactor } from "../redact.mjs";
import { createTaskRoutes } from "../routes/tasks.mjs";

const input = { issue: 788, title: "Preserve completion", prompt: "Immutable goal", agent: "codex" };
const secret = ["synthetic", "finalization", "canary", "788"].join("-");
const journal = "task-finalization-first788.json";
const completed = {
  id: "first788", ...input, state: "succeeded", reason: null, exit: 0,
  created_at: "2026-11-08T12:00:00Z", ended_at: "2026-11-08T12:01:00Z",
  branch: "feature/wb-first788-preserve-completion", worktree: ".cache/worktrees/wb-first788",
  output: "Result kept", diff: "+change", changed: [{ status: "M", path: "README.md" }], lines: { product: 1, tests: 0, docs: 0 },
};
function setup(t) {
  const dir = mkdtempSync(join(tmpdir(), "mcr-finalize-"));
  const stores = [], runners = [];
  const open = () => {
    const store = new SnapshotStore(dir, { secrets: [secret] }); store.load(); stores.push(store); return store;
  };
  const store = open();
  const calls = { starts: 0, waits: [] };
  const runner = (database = store, overrides = {}) => {
    const ids = ["first788", "nexta788", "third788"];
    const value = createTaskRunner({
      store: database, root: "/repo", issueState: async () => "open",
      worktrees: { create: async () => {}, changedFiles: async () => [{ status: "M", path: "README.md" }], diff: async () => `+safe change ${secret}`, lines: async () => ({ product: 1, tests: 2, docs: 0 }) },
      startProcess: () => { calls.starts++; return { done: Promise.resolve({ code: 0, reason: null, output: `Result kept ${secret}` }), cancel() {}, output: () => "live" }; },
      redact: createRedactor({ root: "/repo" }), makeId: () => ids.shift(), wait: async ms => { calls.waits.push(ms); }, ...overrides,
    });
    runners.push(value); return value;
  };
  t.after(async () => {
    for (const r of runners) await r.shutdown().catch(() => {});
    for (const s of stores) s.close();
    rmSync(dir, { recursive: true, force: true });
  });
  return { dir, store, calls, open, runner };
}
function failSaves(store) {
  const save = store.tasks.save.bind(store.tasks);
  let failures = 0;
  store.tasks.save = task => {
    if (["succeeded", "failed", "timeout", "cancelled"].includes(task.state)) { failures++; throw Object.assign(new Error(secret), { code: "SQLITE_BUSY" }); }
    return save(task);
  };
  return { restore: () => { store.tasks.save = save; }, failures: () => failures };
}

test("a real SQLite busy completion retries after journaling and the next task succeeds", async t => {
  const h = setup(t), lock = new DatabaseSync(join(h.dir, "mcr.db"));
  t.after(() => lock.close());
  let retryState, pendingBytes, revisions;
  const runner = h.runner(h.store, { wait: async ms => {
    h.calls.waits.push(ms);
    retryState = runner.list().find(task => task.state === "finalizing");
    pendingBytes = readFileSync(join(h.dir, `task-finalization-${retryState.id}.json`), "utf8");
    revisions = h.store.db.prepare("SELECT * FROM prompt_revisions").all();
    lock.exec("ROLLBACK");
  }, startProcess: () => {
    h.calls.starts++;
    h.store.db.exec("PRAGMA busy_timeout=0");
    lock.exec("BEGIN IMMEDIATE");
    return { done: Promise.resolve({ code: 0, reason: null, output: `Result kept ${secret}` }), cancel() {}, output: () => "live" };
  } });
  await runner.start(input); await runner.idle();
  assert.equal(retryState.state, "finalizing");
  assert.match(retryState.reason, /awaiting storage/);
  assert.match(pendingBytes, /Result kept/); assert(!pendingBytes.includes(secret));
  assert.equal(revisions.length, 1); assert.equal(revisions[0].prompt, input.prompt);
  assert.equal(runner.get("first788").state, "succeeded");
  assert.match(h.store.tasks.get("first788").output, /Result kept/);
  assert.equal(existsSync(join(h.dir, journal)), false);
  await runner.start(input); await runner.idle();
  assert.equal(runner.get("nexta788").state, "succeeded");
  assert.equal(h.calls.starts, 2);
  assert.deepEqual(h.calls.waits, [100, 100]);
});

test("exhausted saves expose finalizing in API and filters, retain sanitized result, and recover on restart", async t => {
  const h = setup(t), failures = failSaves(h.store);
  let pulls = 0;
  const runner = h.runner(h.store, { pullRequest: async () => { pulls++; return { number: 1 }; } });
  await runner.start(input); await runner.idle();
  assert.equal(failures.failures(), 4);
  assert.deepEqual(h.calls.waits, [100, 500, 1500]);
  assert.equal(h.store.tasks.get("first788").state, "running", "SQLite did not falsely acknowledge the result");
  const api = createTaskRoutes({ runner });
  const response = await api.handle("GET", "/api/tasks/first788");
  assert.equal(response.body.task.state, "finalizing");
  assert.match(response.body.task.output, /Result kept/);
  assert(!JSON.stringify(response).includes(secret));
  const page = runner.page(new URLSearchParams("state=finalizing&size=1"));
  assert.equal(page.matching, 1); assert.equal(page.items[0].state, "finalizing");
  assert.equal(runner.page(new URLSearchParams("state=running")).matching, 0);
  assert(!JSON.stringify(page).includes(input.prompt));
  await assert.rejects(runner.pull("first788"), /still running or saving/);
  assert.equal(pulls, 0);
  await assert.rejects(runner.start(input), error => error.status === 503 && !error.message.includes(secret));
  assert.equal(h.calls.starts, 1, "a pending result never starts another agent");
  assert.equal(lstatSync(join(h.dir, journal)).mode & 0o777, 0o600);
  assert(!readFileSync(join(h.dir, journal), "utf8").includes(secret));
  runner.assertCanStop();
  await runner.shutdown(); h.store.close();
  const reopened = h.open(), resumed = h.runner(reopened);
  await resumed.idle();
  assert.equal(h.calls.starts, 1, "restart saves the result without rerunning the agent");
  assert.equal(resumed.get("first788").state, "succeeded");
  assert.match(resumed.get("first788").output, /Result kept/);
  assert.equal(resumed.get("first788").prompt, input.prompt);
  assert.equal(existsSync(join(h.dir, journal)), false);
  await resumed.start(input); await resumed.idle();
  assert.equal(resumed.get("nexta788").state, "succeeded");
});

test("an interrupted retry resumes a journal even before the first SQLite result save", async t => {
  const h = setup(t);
  h.store.tasks.save({ ...completed, state: "running", reason: null, ended_at: null, output: "" });
  h.store.tasks.stageFinalization(completed);
  h.store.close();
  const reopened = h.open(), runner = h.runner(reopened);
  await runner.idle();
  assert.deepEqual(reopened.tasks.get("first788"), completed);
  assert.equal(h.calls.starts, 0);
});

test("a committed result with interrupted journal cleanup replays idempotently", async t => {
  const h = setup(t);
  h.store.tasks.save({ ...completed, state: "running" });
  h.store.tasks.stageFinalization(completed);
  h.store.tasks.save(completed);
  const runner = h.runner(); await runner.idle();
  assert.deepEqual(h.store.tasks.get("first788"), completed);
  assert.equal(existsSync(join(h.dir, journal)), false);
  assert.equal(h.store.db.prepare("SELECT count(*) n FROM prompt_revisions").get().n, 1);
});

test("journal identity, prompt, terminal-state and path checks preserve original records", t => {
  const h = setup(t);
  h.store.tasks.save({ ...completed, state: "running" });
  for (const patch of [{ prompt: "Changed revision" }, { issue: 1 }, { agent: "ollama" }, { state: "running" }, { id: "../other" }]) {
    assert.throws(() => h.store.tasks.stageFinalization({ ...completed, ...patch }));
    assert.equal(existsSync(join(h.dir, journal)), false);
  }
  const outside = join(h.dir, "outside.txt"); writeFileSync(outside, "unchanged");
  symlinkSync(outside, join(h.dir, journal));
  assert.throws(() => h.store.tasks.pendingFinalizations());
  assert.equal(readFileSync(outside, "utf8"), "unchanged");
  assert.equal(h.store.tasks.get("first788").prompt, input.prompt);
});

test("backup and restore refuse a pending completion before publishing or replacing a database", async t => {
  const h = setup(t);
  h.store.tasks.save({ ...completed, state: "running" });
  await backupDatabase(h.dir, "before.db", { secrets: [secret] });
  h.store.tasks.stageFinalization(completed);
  const before = readFileSync(join(h.dir, journal));
  await assert.rejects(backupDatabase(h.dir, "bad.db", { secrets: [secret] }), { code: "TASK_FINALIZATION_PENDING" });
  assert.equal(existsSync(join(h.dir, "bad.db")), false);
  assert.throws(() => restoreDatabase(h.dir, "before.db", { secrets: [secret] }), { code: "TASK_FINALIZATION_PENDING" });
  assert.deepEqual(readFileSync(join(h.dir, journal)), before);
  h.store.tasks.commitFinalization(completed);
  await backupDatabase(h.dir, "after.db", { secrets: [secret] });
  for (const name of readdirSync(h.dir).filter(name => /\.db(?:-wal|-shm)?$/.test(name))) assert(!readFileSync(join(h.dir, name)).includes(Buffer.from(secret)));
});

test("a failed journal write blocks local and separate-process backup until the in-memory result is durable", async t => {
  const h = setup(t), runner = h.runner(), stage = h.store.tasks.stageFinalization.bind(h.store.tasks);
  await backupDatabase(h.dir, "before-unstaged.db", { secrets: [secret] });
  h.store.tasks.stageFinalization = () => { throw new Error(secret); };
  await runner.start(input); await runner.idle();
  assert.equal(runner.get("first788").state, "finalizing");
  assert.match(runner.get("first788").output, /Result kept/);
  assert.match(runner.get("first788").reason, /memory only.*Do not restart yet/);
  assert.equal(existsSync(join(h.dir, journal)), false, "staging failed, so no journal can protect the backup");
  await assert.rejects(backupDatabase(h.dir, "unstaged.db", { secrets: [secret] }), { code: "TASK_FINALIZATION_PENDING" });
  assert.throws(() => restoreDatabase(h.dir, "before-unstaged.db", { forceRunningWriter: true, secrets: [secret] }), { code: "TASK_FINALIZATION_PENDING" });
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { backupDatabase } from ${JSON.stringify(new URL("../db-tool.mjs", import.meta.url).href)};
    try { await backupDatabase(process.argv[1], "unstaged-child.db", { secrets: [] }); process.stdout.write("unexpected success"); }
    catch(error) { process.stdout.write(error.code); process.exitCode=3; }
  `, h.dir], { env: { PATH: process.env.PATH, MCR_PROJECT_ROOT: h.dir }, encoding: "utf8", timeout: 10000 });
  assert.equal(child.status, 3); assert.equal(child.stdout, "TASK_FINALIZATION_PENDING");
  assert.equal(existsSync(join(h.dir, "unstaged.db")), false);
  assert.equal(existsSync(join(h.dir, "unstaged-child.db")), false);
  assert.throws(() => runner.assertCanStop(), error => error.status === 503 && !error.message.includes(secret));
  await assert.rejects(runner.shutdown(), error => error.status === 503 && !error.message.includes(secret));
  h.store.tasks.stageFinalization = stage;
  await runner.shutdown();
  assert.equal(h.store.tasks.get("first788").state, "succeeded", "shutdown retries after storage is repaired");
  assert.match(h.store.tasks.get("first788").output, /Result kept/);
  runner.assertCanStop();
  await backupDatabase(h.dir, "after-unstaged.db", { secrets: [secret] });
  const saved = new DatabaseSync(join(h.dir, "after-unstaged.db"), { readOnly: true });
  try { assert.match(saved.prepare("SELECT payload FROM workbench_tasks WHERE id=?").get("first788").payload, /Result kept/); }
  finally { saved.close(); }
});

test("a killed process replays its durable pending completion without a second agent", async t => {
  const h = setup(t);
  h.store.close();
  const module = name => new URL(`../${name}`, import.meta.url).href;
  const script = `
    import { SnapshotStore } from ${JSON.stringify(module("store.mjs"))};
    import { createTaskRunner } from ${JSON.stringify(module("workbench/tasks.mjs"))};
    const store = new SnapshotStore(process.argv[1]); store.load();
    const save = store.tasks.save.bind(store.tasks);
    store.tasks.save = task => { if(task.state === "succeeded") throw Error("synthetic busy"); return save(task); };
    const runner = createTaskRunner({store,root:"/repo",issueState:async()=>"open",
      worktrees:{create:async()=>{},changedFiles:async()=>[],lines:async()=>({product:0,tests:0,docs:0}),diff:async()=>""},
      startProcess:()=>({done:Promise.resolve({code:0,reason:null,output:"Recovered after process crash"}),cancel(){},output:()=>""}),
      redact:text=>({text}),makeId:()=>"first788",wait:async()=>{process.send("staged");await new Promise(()=>{});}});
    await runner.start(${JSON.stringify(input)});
  `;
  const child = spawn(process.execPath, ["--input-type=module", "-e", script, h.dir], {
    env: { PATH: process.env.PATH, MCR_PROJECT_ROOT: h.dir }, stdio: ["ignore", "ignore", "ignore", "ipc"],
  });
  t.after(() => { if(child.exitCode === null && child.signalCode === null) child.kill("SIGKILL"); });
  let timeout;
  try {
    await Promise.race([
      once(child, "message"),
      once(child, "exit").then(() => { throw Error("child exited before durable completion"); }),
      new Promise((_, reject) => { timeout = setTimeout(() => reject(Error("bounded child proof timed out")), 5000); }),
    ]);
  } finally { clearTimeout(timeout); }
  assert.match(readFileSync(join(h.dir, journal), "utf8"), /Recovered after process crash/);
  const exited = once(child, "exit"); child.kill("SIGKILL"); await exited;
  const reopened = h.open(), runner = h.runner(reopened); await runner.idle();
  assert.equal(h.calls.starts, 0);
  assert.equal(runner.get("first788").state, "succeeded");
  assert.equal(runner.get("first788").output, "Recovered after process crash");
  assert.equal(runner.get("first788").prompt, input.prompt);
  assert.equal(existsSync(join(h.dir, journal)), false);
});
