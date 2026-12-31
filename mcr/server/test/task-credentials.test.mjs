import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { backupDatabase } from "../db-tool.mjs";
import { SnapshotStore } from "../store.mjs";
import { createTaskRunner } from "../workbench/tasks.mjs";
import { createObservedRedactor } from "../redact.mjs";

const dirs = [], stores = [], runners = [];
const id = "cred643a";
const knownToken = "synthetic-known-token-643-opaque";
const fragments = [
  "alpha,omega",
  "comma-tail-643",
  "unique-suffix-643",
  "marker-tail-643",
  "second-marker-tail-643",
  "part with spaces",
  "space-tail-643",
  "double-quoted-candidate-643",
  "single-quoted-candidate-643",
  "canary643aa",
  "quoted-key-label-secret-643",
  "quoted-key-value-secret-643",
  "legacy-json-property-name-643",
  "legacy-json-property-value-643",
  "runner-json-property-name-643",
  "runner-json-property-value-643",
  knownToken,
];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-task-credentials-"));
  dirs.push(dir);
  return dir;
};
const storeAt = (dir) => {
  const store = new SnapshotStore(dir, { secrets: [knownToken] });
  stores.push(store);
  store.load();
  return store;
};
const task = (overrides = {}) => ({
  id,
  issue: 643,
  title: "Keep the public goal",
  agent: "codex",
  prompt: "Preserve this prompt.",
  state: "succeeded",
  created_at: "2026-11-06T10:00:00.000Z",
  branch: `feature/wb-${id}-credential-boundary`,
  worktree: `.cache/worktrees/wb-${id}`,
  output: "Completed safely.",
  changed: [],
  lines: null,
  ...overrides,
});
const legacy = (dir, record) => {
  mkdirSync(join(dir, "tasks"), { recursive: true, mode: 0o700 });
  writeFileSync(join(dir, "tasks", `${record.id}.json`), JSON.stringify(record), { mode: 0o600 });
};
const backupDirs = (dir) => readdirSync(dir).filter((name) => name.startsWith("tasks-backup-"));
const quotedCandidates = () => [
  '"ordinary\npassword=double-quoted-candidate-643\n": value',
  "'ordinary\npassword=single-quoted-candidate-643\n': value",
  '"ordinary password=canary643aa": value',
  '"ordinary password=quoted-key-label-secret-643_password": "quoted-key-value-secret-643"',
];
const assertNoFragments = (paths) => {
  for (const path of paths) {
    const bytes = readFileSync(path);
    for (const fragment of fragments) assert.equal(bytes.includes(Buffer.from(fragment)), false, `${path} retained a credential fragment`);
  }
};

after(async () => {
  for (const runner of runners) await runner.shutdown();
  for (const store of stores) store.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

test("legacy credential lines are removed from sanitized backups and SQLite artifacts while originals stay unchanged", async () => {
  const dir = temp();
  const prompt = [
    "Public goal: keep this line visible.",
    "password=alpha,omega; comma-tail-643",
    "password=[REDACTED]unique-suffix-643, marker-tail-643",
    "password=[REDACTED_SECRET]unique-suffix-643 ; second-marker-tail-643",
    "password=part with spaces space-tail-643",
    ...quotedCandidates(),
    JSON.stringify({ public: "keep", password: "json-secret-fragment-643", after: "retained" }),
  ].join("\n");
  fragments.push("json-secret-fragment-643");
  const record = task({ prompt, output: `Public result.\npassword=alpha,omega; comma-tail-643\n${knownToken}`, diff: `+ password=[REDACTED]unique-suffix-643, marker-tail-643` });
  legacy(dir, record);
  const originalPath = join(dir, "tasks", `${id}.json`);
  const originalBytes = readFileSync(originalPath);

  const store = storeAt(dir);
  const saved = store.tasks.get(id);
  assert.match(saved.prompt, /Public goal: keep this line visible\./);
  assert.equal(saved.prompt.includes("comma-tail-643"), false);
  const lines = saved.prompt.split("\n");
  assert.ok(lines.some((line) => line.includes('"[REDACTED]": "[REDACTED]"')), "quoted key containing a credential assignment masks its key and value");
  const jsonLine = lines.at(-1);
  assert.deepEqual(JSON.parse(jsonLine), { public: "keep", password: "[REDACTED]", after: "retained" });
  assert.equal(saved.output.includes("Public result."), true);
  assert.equal(store.tasks.save(saved).prompt, saved.prompt, "later saves remain idempotently sanitized");
  assert.deepEqual(readFileSync(originalPath), originalBytes, "legacy inputs remain untouched");

  await backupDatabase(dir, "credential-vacuum-backup.db", { secrets: [knownToken] });
  const generated = [
    "mcr.db", "mcr.db-wal", "mcr.db-shm", "credential-vacuum-backup.db",
    join(backupDirs(dir)[0], "manifest.json"),
    join(backupDirs(dir)[0], "tasks", `${id}.json`),
  ].map((name) => join(dir, name)).filter(existsSync);
  assertNoFragments(generated);
  store.close();
});

test("task runner forwards and saves sanitized prompt, output and diff without agent or Git processes", async () => {
  const dir = temp(), store = storeAt(dir), calls = [];
  const prompt = [
    "Public goal: retain this agent instruction.",
    "password=alpha,omega; comma-tail-643",
    "password=[REDACTED]unique-suffix-643, marker-tail-643",
    "password=[REDACTED_SECRET]unique-suffix-643 ; second-marker-tail-643",
    "password=part with spaces space-tail-643",
    ...quotedCandidates(),
  ].join("\n");
  const output = "Completed. password=[REDACTED_SECRET]unique-suffix-643 ; second-marker-tail-643";
  const diff = "+ password=part with spaces space-tail-643";
  const runner = createTaskRunner({
    store,
    root: "/synthetic/repo",
    issueState: async () => "open",
    worktrees: {
      create: async () => {},
      changedFiles: async () => [{ status: "M", path: "README.md" }],
      lines: async () => ({ product: 1, tests: 0, docs: 0 }),
      diff: async () => diff,
    },
    startProcess: (spec) => {
      calls.push(spec);
      return { done: Promise.resolve({ code: 0, reason: null, output }), cancel() {}, output: () => output };
    },
    redact: (value) => ({ text: value }),
    makeId: () => id,
  });
  runners.push(runner);

  await runner.start({ issue: 643, title: "Credential boundary task", prompt, agent: "codex" });
  await runner.idle();
  assert.equal(calls.length, 1, "only the injected fake agent runner starts");
  assert.ok(calls[0].input.includes("Public goal: retain this agent instruction."));
  for (const fragment of fragments) {
    assert.equal(calls[0].input.includes(fragment), false, "agent input retained a credential fragment");
    assert.equal(JSON.stringify(runner.get(id)).includes(fragment), false, "saved task retained a credential fragment");
  }
  const saved = store.tasks.get(id);
  assert.equal(saved.prompt.includes("Public goal: retain this agent instruction."), true);
  assert.equal(saved.output.includes("Completed."), true);
  assert.match(saved.diff, /\[REDACTED\]/, "credential line is visibly masked");
  assert.deepEqual(store.tasks.save(saved), saved, "later runner saves remain idempotently sanitized");
});

test("credential-bearing JSON property names are masked across legacy import, storage, backup and runner forwarding", async () => {
  const dir = temp(), legacyId = "cred643b", runnerId = "cred643c";
  const legacyPrompt = JSON.stringify({
    goal: "Legacy public goal survives.",
    "report password=legacy-json-property-name-643_password": "legacy-json-property-value-643",
  });
  const record = task({
    id: legacyId,
    branch: `feature/wb-${legacyId}-credential-boundary`,
    worktree: `.cache/worktrees/wb-${legacyId}`,
    prompt: legacyPrompt,
  });
  legacy(dir, record);
  const originalPath = join(dir, "tasks", `${legacyId}.json`);
  const originalBytes = readFileSync(originalPath);
  const store = storeAt(dir);
  const savedLegacy = store.tasks.get(legacyId);
  const safeLegacyPrompt = JSON.parse(savedLegacy.prompt);
  assert.equal(safeLegacyPrompt.goal, "Legacy public goal survives.");
  assert.equal(safeLegacyPrompt["[REDACTED]"], "[REDACTED]");
  assert.equal(JSON.stringify(safeLegacyPrompt).includes("legacy-json-property"), false);
  assert.deepEqual(store.tasks.save(savedLegacy), savedLegacy, "legacy JSON stays sanitized on later saves");
  assert.deepEqual(readFileSync(originalPath), originalBytes, "the legacy source remains byte-for-byte unchanged");

  const runnerPrompt = JSON.stringify({
    goal: "Runner public goal survives.",
    "report password=runner-json-property-name-643_password": "runner-json-property-value-643",
    nested: { [`opaque-${knownToken}`]: "private configured-key value" },
  });
  const calls = [];
  const runner = createTaskRunner({
    store,
    root: "/synthetic/repo",
    issueState: async () => "open",
    worktrees: {
      create: async () => {},
      changedFiles: async () => [{ status: "M", path: "README.md" }],
      lines: async () => ({ product: 1, tests: 0, docs: 0 }),
      diff: async () => "+ public line",
    },
    startProcess: (spec) => {
      calls.push(spec);
      return { done: Promise.resolve({ code: 0, reason: null, output: "Completed safely." }), cancel() {}, output: () => "Completed safely." };
    },
    redact: (value) => ({ text: value }),
    makeId: () => runnerId,
  });
  runners.push(runner);
  await runner.start({ issue: 643, title: "Credential property task", prompt: runnerPrompt, agent: "codex" });
  await runner.idle();
  assert.equal(calls.length, 1, "only the injected fake agent runner starts");
  const forwardedPrompt = calls[0].input.slice(calls[0].input.lastIndexOf("\n\n") + 2);
  const safeForwardedPrompt = JSON.parse(forwardedPrompt);
  assert.equal(safeForwardedPrompt.goal, "Runner public goal survives.");
  assert.equal(safeForwardedPrompt["[REDACTED]"], "[REDACTED]");
  assert.equal(JSON.stringify(safeForwardedPrompt).includes("runner-json-property"), false);
  const savedRunner = store.tasks.get(runnerId);
  assert.deepEqual(JSON.parse(savedRunner.prompt), safeForwardedPrompt);
  assert.deepEqual(store.tasks.save(savedRunner), savedRunner, "runner JSON stays sanitized on later saves");

  await backupDatabase(dir, "credential-property-vacuum-backup.db", { secrets: [knownToken] });
  const generated = [
    "mcr.db", "mcr.db-wal", "mcr.db-shm", "credential-property-vacuum-backup.db",
    join(backupDirs(dir)[0], "manifest.json"),
    join(backupDirs(dir)[0], "tasks", `${legacyId}.json`),
  ].map((name) => join(dir, name)).filter(existsSync);
  assertNoFragments(generated);
});


test("the recursive policy keeps private-entry context before the observed output redactor", async () => {
  const dir = temp(), store = storeAt(dir), propertyName = "ghp_" + "a".repeat(24);
  const output = JSON.stringify({ public: "Public output survives.", [propertyName]: "private-result-734" });
  const diff = JSON.stringify({ public: "Public diff survives.", [propertyName]: "private-diff-734" });
  fragments.push(propertyName, "private-result-734", "private-diff-734");
  let complete;
  const done = new Promise((resolve) => { complete = resolve; });
  const runner = createTaskRunner({
    store, root: "/synthetic/repo", issueState: async () => "open",
    worktrees: { create: async () => {}, changedFiles: async () => [{ status: "M", path: "README.md" }], lines: async () => ({ product: 1, tests: 0, docs: 0 }), diff: async () => diff },
    startProcess: () => ({ done, cancel() {}, output: () => output }),
    redact: createObservedRedactor({ root: "/synthetic/repo", home: "/synthetic/home" }), makeId: () => "live734a",
  });
  runners.push(runner);
  const live = await runner.start({ issue: 643, title: "Private entry context", prompt: "Use named QA references.", agent: "codex" });
  assert.equal(live.output.includes("private-result-734"), false);
  assert.ok(live.output.includes("Public output survives."));
  complete({ code: 0, reason: null, output });
  await runner.idle();
  const saved = store.tasks.get("live734a");
  assert.equal(saved.state, "succeeded");
  assert.ok(saved.diff.includes("Public diff survives."));
  assert.equal(JSON.stringify(saved).includes("private-result-734"), false);
  assert.equal(JSON.stringify(saved).includes("private-diff-734"), false);
  await backupDatabase(dir, "context-backup.db", { secrets: [knownToken] });
  assertNoFragments(["mcr.db", "mcr.db-wal", "mcr.db-shm", "context-backup.db"].map((n) => join(dir, n)).filter(existsSync));
});

test("a rejected async result is visibly withheld without raw mutable state or a stuck runner", async () => {
  const dir = temp(), store = storeAt(dir);
  const collision = JSON.stringify({ [`first-${knownToken}`]: "private-first-734", [`second-${knownToken}`]: "private-second-734" });
  fragments.push("private-first-734", "private-second-734");
  let runs = 0;
  const rejected = [collision, "[".repeat(5000) + "0" + "]".repeat(5000)];
  const runner = createTaskRunner({
    store, root: "/synthetic/repo", issueState: async () => "open",
    worktrees: { create: async () => {}, changedFiles: async () => [], lines: async () => ({ product: 0, tests: 0, docs: 0 }), diff: async () => "" },
    startProcess: () => { const output = rejected[runs++] ?? "Public next result."; return { done: Promise.resolve({ code: 0, reason: null, output }), cancel() {}, output: () => output }; },
    redact: createObservedRedactor({ root: "/synthetic/repo", home: "/synthetic/home" }), makeId: () => `coll734${["a", "b", "c"][runs]}`,
  });
  runners.push(runner);
  await runner.start({ issue: 643, title: "Withhold unsafe result", prompt: "Use names only.", agent: "codex" });
  await runner.idle();
  const failed = runner.get("coll734a");
  assert.equal(failed.state, "failed");
  assert.equal(failed.reason, "credential sanitization failed");
  assert.match(failed.output, /withheld/);
  assert.equal(failed.changed, null);
  assert.equal(failed.diff, null);
  for (const fragment of [knownToken, "private-first-734", "private-second-734"]) {
    assert.equal(JSON.stringify(runner.list()).includes(fragment), false);
    assert.equal(JSON.stringify(store.tasks.get("coll734a")).includes(fragment), false);
  }
  await runner.start({ issue: 643, title: "Withhold complex result", prompt: "Use names only.", agent: "codex" });
  await runner.idle();
  assert.equal(runner.get("coll734b").state, "failed");
  assert.equal(runner.get("coll734b").reason, "credential sanitization failed");
  await runner.start({ issue: 643, title: "Safe next task", prompt: "Use names only.", agent: "codex" });
  await runner.idle();
  assert.equal(runner.get("coll734c").state, "succeeded");
  await backupDatabase(dir, "rejection-backup.db", { secrets: [knownToken] });
  assertNoFragments(["mcr.db", "mcr.db-wal", "mcr.db-shm", "rejection-backup.db"].map((n) => join(dir, n)).filter(existsSync));
});
