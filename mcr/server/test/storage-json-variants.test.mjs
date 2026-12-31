import { after, test } from "node:test";
import assert from "node:assert/strict";
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { SnapshotStore } from "../store.mjs";
import { backupDatabase, restoreDatabase } from "../db-tool.mjs";
import { createStoragePolicy } from "../storage-secrets.mjs";
import { createTaskRunner } from "../workbench/tasks.mjs";

const SECRET = "synthetic-json-variant-canary-643";
const dirs = [], stores = [], runners = [];
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-json-variants-"));
  dirs.push(dir);
  return dir;
};
const open = (dir, secrets = [SECRET]) => {
  const store = new SnapshotStore(dir, { secrets });
  stores.push(store);
  store.load();
  return store;
};
const encoded = (text) => [...text].map((char) => `\\u${char.codePointAt(0).toString(16).padStart(4, "0")}`).join("");

function filesBelow(root) {
  const result = [];
  const visit = (dir) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name);
      if (entry.isDirectory()) visit(path);
      else if (entry.isFile()) result.push(relative(root, path));
    }
  };
  visit(root);
  return result;
}

function assertNoSecret(paths) {
  for (const path of paths.filter(existsSync)) assert.equal(readFileSync(path).includes(Buffer.from(SECRET)), false, `${path} retains the synthetic canary`);
}

function task(id, prompt) {
  return {
    id, issue: 643, title: "Preserve the public task goal", agent: "codex", prompt, state: "succeeded",
    created_at: "2026-11-07T10:00:00.000Z", branch: `feature/wb-${id}-json-variants`,
    worktree: `.cache/worktrees/wb-${id}`, output: "Completed safely.", changed: [], lines: null,
  };
}

function assertNoSecretDecoded(value) {
  if (typeof value === "string") {
    assert.equal(value.includes(SECRET), false, "decoded values must not retain the configured canary");
    let parsed, isJson = false;
    try { parsed = JSON.parse(value); isJson = true; }
    catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    if (isJson && parsed !== value) assertNoSecretDecoded(parsed);
  } else if (Array.isArray(value)) value.forEach(assertNoSecretDecoded);
  else if (value && typeof value === "object") {
    for (const [key, child] of Object.entries(value)) {
      assert.equal(key.includes(SECRET), false, "decoded keys must not retain the configured canary");
      assertNoSecretDecoded(child);
    }
  }
}

const duplicateVariants = [
  ["direct password overwrite", String.raw`{"password":"ordinary public value","password":"${SECRET}"}`],
  ["nested duplicate", String.raw`{"outer":{"inner":{"value":"first","value":"${SECRET}"}}}`],
  ["array object duplicate", String.raw`[{"value":"first","value":"${SECRET}"},{"public":"kept"}]`],
  ["escaped equivalent key", String.raw`{"password":"ordinary public value","passw\u006frd":"${SECRET}"}`],
  ["secret then public duplicate", String.raw`{"value":"${SECRET}","value":"public replacement"}`],
  ["escaped secret then escaped public duplicate", String.raw`{"value":"${encoded(SECRET)}","va\u006cue":"public replacement"}`],
  ["recursively string encoded", JSON.stringify(JSON.stringify(String.raw`{"nested":{"value":"first","value":"${SECRET}"}}`))],
  ["embedded prose duplicate", `Allowed prefix ${String.raw`{"value":"first","value":"${SECRET}"}`} allowed suffix`],
];

after(async () => {
  for (const runner of runners) await runner.shutdown();
  for (const store of stores) store.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

test("direct, nested, array, recursively encoded and prose JSON sanitize decoded secret values", () => {
  const sanitize = createStoragePolicy({ secrets: [SECRET] });
  const direct = `{"public":"keep","value":"${encoded(SECRET)}"}`;
  const variants = [
    direct,
    JSON.stringify({ wrapper: direct, public: "keep outer field" }),
    JSON.stringify([direct, JSON.stringify({ nested: { value: SECRET, public: "keep array field" } })]),
    JSON.stringify(JSON.stringify(JSON.stringify({ wrapper: { value: SECRET, public: "keep recursive field" } }))),
  ];
  for (const variant of variants) {
    const safe = sanitize(variant);
    assert.equal(typeof safe, "string");
    assertNoSecretDecoded(safe);
    assert.equal(safe.includes(SECRET), false);
  }

  const prose = `Allowed lead text ${direct} allowed tail text`;
  const safeProse = sanitize(prose);
  assert.ok(safeProse.startsWith("Allowed lead text "));
  assert.ok(safeProse.endsWith(" allowed tail text"));
  assertNoSecretDecoded(safeProse);

  const independent = sanitize(JSON.stringify([{ same: "first object" }, { same: "second object" }]));
  assert.deepEqual(JSON.parse(independent), [{ same: "first object" }, { same: "second object" }]);
});

test("bounded duplicate matrix rejects decoded-key overwrite ambiguity", () => {
  const sanitize = createStoragePolicy({ secrets: [SECRET] });
  for (const [name, input] of duplicateVariants) {
    assert.throws(() => sanitize(input), (error) => error.code === "CREDENTIAL_KEY_COLLISION" && !error.message.includes(SECRET), name);
  }
});

test("every duplicate variant is rejected by task start and repository before persistence", async () => {
  const dir = temp(), store = open(dir), calls = { worktree: 0, process: 0 };
  const runner = createTaskRunner({
    store, root: "/synthetic/repo", issueState: async () => "open",
    worktrees: { create: async () => { calls.worktree++; }, changedFiles: async () => [], lines: async () => ({ product: 0, tests: 0, docs: 0 }) },
    startProcess: () => { calls.process++; throw new Error("synthetic process must not start"); },
    redact: (text) => ({ text }), makeId: () => "json643a",
  });
  runners.push(runner);
  for (let index = 0; index < duplicateVariants.length; index++) {
    const [name, prompt] = duplicateVariants[index];
    await assert.rejects(
      runner.start({ issue: 643, title: `Reject ambiguous task JSON ${index}`, prompt, agent: "codex" }),
      (error) => error.code === "CREDENTIAL_KEY_COLLISION" && !error.message.includes(SECRET),
      name,
    );
    assert.throws(() => store.tasks.save(task(`json${index.toString(36).padStart(2, "0")}a0`, prompt)), { code: "CREDENTIAL_KEY_COLLISION" }, name);
  }

  assert.deepEqual(calls, { worktree: 0, process: 0 });
  assert.deepEqual(runner.list(), []);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM workbench_tasks").get().n, 0);
  assert.equal(store.db.prepare("SELECT count(*) AS n FROM prompt_revisions").get().n, 0);
  assertNoSecret(filesBelow(dir).map((name) => join(dir, name)));
});

test("every duplicate variant refuses legacy task and evidence migration without rewriting originals", () => {
  for (let index = 0; index < duplicateVariants.length; index++) {
    const [name, variant] = duplicateVariants[index];
    const taskDir = temp(), legacyId = `mtrx${index.toString(36).padStart(4, "0")}`;
    mkdirSync(join(taskDir, "tasks"), { recursive: true, mode: 0o700 });
    const taskPath = join(taskDir, "tasks", `${legacyId}.json`);
    writeFileSync(taskPath, JSON.stringify(task(legacyId, variant)), { mode: 0o600 });
    const taskBytes = readFileSync(taskPath);
    const taskStore = new SnapshotStore(taskDir, { secrets: [SECRET] });
    stores.push(taskStore);
    assert.throws(() => taskStore.load(), { code: "CREDENTIAL_KEY_COLLISION" }, `${name}: legacy task input is rejected`);
    assert.deepEqual(readFileSync(taskPath), taskBytes, `${name}: legacy task original remains unchanged`);
    assert.equal(existsSync(join(taskDir, "mcr.db")), true);
    assert.equal(taskStore.db.isOpen, false, "failed migration closes its database handle");

    const evidenceDir = temp();
    const sourcePath = join(evidenceDir, "sources.json");
    const sourceBytes = Buffer.from(JSON.stringify({ synthetic: { data: { note: variant } } }));
    writeFileSync(sourcePath, sourceBytes, { mode: 0o600 });
    const evidenceStore = new SnapshotStore(evidenceDir, { secrets: [SECRET] });
    stores.push(evidenceStore);
    assert.throws(() => evidenceStore.load(), { code: "CREDENTIAL_KEY_COLLISION" }, `${name}: legacy evidence input is rejected`);
    assert.deepEqual(readFileSync(sourcePath), sourceBytes, `${name}: legacy evidence original remains unchanged`);
    assert.equal(evidenceStore.db.isOpen, false, "failed migration closes its database handle");
  }
});

test("legacy task and evidence migration sanitizes safe variants while retaining original inputs", () => {
  const dir = temp(), legacyId = "json643b";
  const prompt = JSON.stringify({
    public: "Legacy public goal survives.",
    nested: JSON.stringify({ value: SECRET, public: "Nested public value survives." }),
  });
  const record = task(legacyId, prompt);
  mkdirSync(join(dir, "tasks"), { recursive: true, mode: 0o700 });
  const taskPath = join(dir, "tasks", `${legacyId}.json`);
  writeFileSync(taskPath, JSON.stringify(record), { mode: 0o600 });
  const taskBytes = readFileSync(taskPath);

  const sources = { synthetic: { data: { direct: SECRET, nested: JSON.stringify({ value: SECRET, public: "Evidence public value survives." }) } } };
  const sourcePath = join(dir, "sources.json");
  writeFileSync(sourcePath, JSON.stringify(sources), { mode: 0o600 });
  const sourceBytes = readFileSync(sourcePath);

  const store = open(dir);
  const savedTask = store.tasks.get(legacyId);
  assert.ok(savedTask.prompt.includes("Legacy public goal survives."));
  assert.equal(savedTask.prompt.includes(SECRET), false);
  assert.equal(JSON.stringify(store.restoredSources).includes(SECRET), false);
  assert.deepEqual(readFileSync(taskPath), taskBytes);
  assert.deepEqual(readFileSync(sourcePath), sourceBytes);

  const generated = filesBelow(dir)
    .filter((name) => name !== "sources.json" && name !== join("tasks", `${legacyId}.json`))
    .map((name) => join(dir, name));
  assertNoSecret(generated);
});

test("every duplicate variant blocks direct SQL backup and restore without replacing target", async () => {
  for (let index = 0; index < duplicateVariants.length; index++) {
    const [name, unsafePrompt] = duplicateVariants[index];
    const sourceDir = temp(), source = open(sourceDir), id = `sqlx${index.toString(36).padStart(4, "0")}`;
    const policy = source.db.prepare("SELECT name,complete,backup FROM import_progress WHERE name='evidence_policy_v2'").get();
    assert.ok(policy && policy.complete === 1 && typeof policy.backup === "string", "the known credential policy has been stamped");
    const payload = {
      id, issue: 643, title: "Synthetic direct SQL task", agent: "codex", state: "succeeded",
      created_at: "2026-11-07T10:00:00.000Z", ended_at: null,
      branch: `feature/wb-${id}-json-variants`, worktree: `.cache/worktrees/wb-${id}`,
      output: "", changed: [], lines: null, reason: null, exit: null,
    };
    source.db.prepare("INSERT INTO workbench_tasks VALUES(?,?,?,?,?,?)")
      .run(id, 643, "codex", "succeeded", payload.created_at, JSON.stringify(payload));
    source.db.prepare("INSERT INTO prompt_revisions VALUES(?,?)").run(id, unsafePrompt);
    source.close();
    const sourceDb = join(sourceDir, "mcr.db"), sourceBefore = readFileSync(sourceDb);

    await assert.rejects(backupDatabase(sourceDir, "unsafe-prompt.db", { secrets: [SECRET] }), { code: "EVIDENCE_UNSAFE" }, name);
    assert.deepEqual(readFileSync(sourceDb), sourceBefore, `${name}: backup refusal preserves source`);
    assert.equal(existsSync(join(sourceDir, "unsafe-prompt.db")), false);
    assert.deepEqual(readdirSync(sourceDir).filter((file) => /stage|staging|lock/i.test(file)), []);

    const targetDir = temp(), target = open(targetDir);
    target.addEvents([]);
    target.addEvents([{ id: `target-${index}`, kind: "log", title: "Preserve safe target evidence" }]);
    target.close();
    const targetDb = join(targetDir, "mcr.db"), targetBefore = readFileSync(targetDb);
    const incoming = join(targetDir, "unsafe-prompt-copy.db");
    copyFileSync(sourceDb, incoming);

    assert.throws(() => restoreDatabase(targetDir, "unsafe-prompt-copy.db", { secrets: [SECRET] }), { code: "EVIDENCE_UNSAFE" }, name);
    assert.deepEqual(readFileSync(targetDb), targetBefore, `${name}: restore refusal preserves target`);
    assert.equal(existsSync(incoming), true);
    assert.deepEqual(readdirSync(targetDir).filter((file) => /stage|staging|maintenance\.lock/i.test(file)), []);
    assertNoSecret([targetDb]);
  }
});
