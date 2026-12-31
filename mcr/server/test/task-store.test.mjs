import { after, test } from "node:test";
import assert from "node:assert/strict";
import { existsSync, mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore, StoreError } from "../store.mjs";
import { backupDatabase, restoreDatabase } from "../db-tool.mjs";

const dirs = [], stores = [];
const knownToken = "mcr-task-store-known-opaque-token-643";
const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-task-store-"));
  dirs.push(dir);
  return dir;
};
const open = (dir) => {
  const store = new SnapshotStore(dir, { secrets: [knownToken] });
  store.load();
  stores.push(store);
  return store;
};
const task = (overrides = {}) => {
  const id = overrides.id ?? "task643a";
  return {
    id,
    issue: 643,
    title: "Store tasks safely",
    agent: "codex",
    prompt: "Preserve this prompt exactly.\nSecond line.",
    state: "queued",
    created_at: "2026-11-06T10:00:00.000Z",
    branch: `feature/wb-${id}-store-tasks`,
    worktree: `.cache/worktrees/wb-${id}`,
    output: "",
    changed: [],
    lines: { product: 0, tests: 0, docs: 0 },
    ...overrides,
  };
};
after(() => {
  for (const store of stores) store.close();
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

test("tasks save, read and reopen with an immutable prompt", () => {
  const dir = temp(), store = open(dir);
  const original = task();
  const saved = store.tasks.save(original);
  assert.equal(saved.id, original.id);
  assert.equal(saved.prompt, original.prompt);
  assert.deepEqual(store.tasks.get(original.id), saved);
  assert.deepEqual(store.tasks.all(), [saved]);

  const reopened = open(dir);
  assert.deepEqual(reopened.tasks.get(original.id), saved);
  assert.deepEqual(reopened.tasks.all(), [saved]);

  assert.throws(
    () => reopened.tasks.save({ ...saved, prompt: `${saved.prompt}\nchanged` }),
    (error) => error instanceof StoreError && error.code === "TASK_PROMPT_CHANGED",
  );
  assert.equal(reopened.tasks.get(original.id).prompt, original.prompt);
});

test("prompt revisions reject direct updates and deletes, and reject orphan rows", () => {
  const store = open(temp());
  const saved = store.tasks.save(task());
  const update = store.db.prepare("UPDATE prompt_revisions SET prompt=? WHERE task_id=?");
  const remove = store.db.prepare("DELETE FROM prompt_revisions WHERE task_id=?");
  assert.throws(() => update.run("tampered", saved.id), /immutable/i);
  assert.throws(() => remove.run(saved.id), /immutable/i);
  assert.throws(() => store.db.prepare("INSERT INTO prompt_revisions(task_id,prompt) VALUES(NULL,'orphan')").run(), /NOT NULL/i);
  assert.throws(() => store.db.prepare("INSERT INTO workbench_tasks VALUES(NULL,643,'codex','queued','2026-11-06','{}')").run(), /NOT NULL/i);
  assert.throws(
    () => store.db.prepare("INSERT INTO prompt_revisions(task_id,prompt) VALUES(?,?)").run("missingtask", "orphan"),
    /FOREIGN KEY/i,
  );
  assert.equal(store.tasks.get(saved.id).prompt, saved.prompt);
});

test("mutable task fields and pull request relation persist without changing the prompt", () => {
  const store = open(temp());
  const initial = task();
  store.tasks.save(initial);
  const updated = store.tasks.save({
    ...initial,
    state: "running",
    output: "Implemented and ready for review.",
    changed: [{ status: "M", path: "mcr/server/store.mjs" }],
    lines: { product: 120, tests: 22, docs: 0 },
    pull: { number: 93, url: "https://git.example.invalid/bassix/basic/pulls/93" },
    diff: "diff --git a/mcr/server/store.mjs b/mcr/server/store.mjs\n+store.tasks.save(task);",
  });
  assert.equal(updated.state, "running");
  assert.equal(updated.output, "Implemented and ready for review.");
  assert.deepEqual(updated.changed, [{ status: "M", path: "mcr/server/store.mjs" }]);
  assert.deepEqual(updated.lines, { product: 120, tests: 22, docs: 0 });
  assert.deepEqual(updated.pull, { number: 93, url: "https://git.example.invalid/bassix/basic/pulls/93" });
  assert.match(updated.diff, /^diff --git /);
  assert.equal(updated.prompt, initial.prompt);
  assert.deepEqual(open(store.dataDir).tasks.get(initial.id), updated);
});

test("same issue and prompt on distinct task IDs stay distinct without an inferred parent", () => {
  const store = open(temp());
  const prompt = "Repeatable synthetic task prompt";
  const first = store.tasks.save(task({ id: "task643b", prompt }));
  const second = store.tasks.save(task({ id: "task643c", prompt }));
  assert.notEqual(first.id, second.id);
  assert.equal(first.issue, second.issue);
  assert.equal(second.issue, first.issue);
  assert.equal(first.prompt, second.prompt);
  assert.deepEqual(store.tasks.all().map(({ id }) => id), [first.id, second.id]);
  const rows = store.db.prepare("SELECT task_id,prompt FROM prompt_revisions ORDER BY task_id").all().map((row) => ({ ...row }));
  assert.deepEqual(rows, [
    { task_id: first.id, prompt },
    { task_id: second.id, prompt },
  ]);
  assert.deepEqual(
    store.db.prepare("PRAGMA table_info(prompt_revisions)").all().map(({ name }) => name),
    ["task_id", "prompt"],
  );
});

test("ordinary task text preserves Unicode, newlines and bytes through save and restart", () => {
  const dir = temp(), store = open(dir);
  const ordinary = "Grüße — 日本語 🧪\r\nsecond line\nthird line";
  const input = task({ title: ordinary, prompt: ordinary, output: ordinary, changed: [{ status: "M", path: ordinary }] });
  const saved = store.tasks.save(input);
  assert.equal(Buffer.from(saved.title).compare(Buffer.from(ordinary)), 0);
  assert.equal(Buffer.from(saved.prompt).compare(Buffer.from(ordinary)), 0);
  assert.equal(Buffer.from(saved.output).compare(Buffer.from(ordinary)), 0);
  assert.equal(Buffer.from(saved.changed[0].path).compare(Buffer.from(ordinary)), 0);
  const reopened = open(dir);
  const loaded = reopened.tasks.get(input.id);
  assert.equal(Buffer.from(loaded.title).compare(Buffer.from(ordinary)), 0);
  assert.equal(Buffer.from(loaded.prompt).compare(Buffer.from(ordinary)), 0);
  assert.equal(Buffer.from(loaded.output).compare(Buffer.from(ordinary)), 0);
  assert.equal(Buffer.from(loaded.changed[0].path).compare(Buffer.from(ordinary)), 0);
});

test("credential assignments and configured opaque token are scrubbed before persistence", async () => {
  const dir = temp(), store = open(dir);
  const password = "mcr-task-password-canary-643";
  const token = "mcr-task-token-canary-643";
  const input = task({
    prompt: `Keep public prose. password=${password}\napi_token: ${token}\nopaque ${knownToken}\n${JSON.stringify({ password, accessToken: token })}`,
    output: `Allowed result text.\naccess_token=${token}; password: ${password}; ${knownToken}\n${JSON.stringify({ token, qaPassword: password })}`,
    diff: `+ ${JSON.stringify({ apiKey: token, password })}`,
  });
  const saved = store.tasks.save(input);
  const serialized = JSON.stringify(saved);
  for (const canary of [password, token, knownToken]) {
    assert.equal(serialized.includes(canary), false);
  }
  assert.equal(saved.prompt.includes("Keep public prose."), true);
  assert.equal(saved.output.includes("Allowed result text."), true);

  const backup = "tasks-vacuum-backup.db";
  await backupDatabase(dir, backup, { secrets: [knownToken] });
  for (const name of ["mcr.db", "mcr.db-wal", "mcr.db-shm", backup]) {
    const path = join(dir, name);
    if (!existsSync(path)) continue;
    const bytes = readFileSync(path);
    for (const canary of [password, token, knownToken]) {
      assert.equal(bytes.includes(Buffer.from(canary)), false);
    }
  }
});

test("backup and restore recover task and prompt together; forced restore stales the old store", async () => {
  const dir = temp(), store = open(dir);
  const original = store.tasks.save(task());
  await backupDatabase(dir, "tasks-backup.db", { secrets: [knownToken] });
  store.tasks.save({ ...original, state: "running", output: "Later mutable state" });

  restoreDatabase(dir, "tasks-backup.db", { forceRunningWriter: true, secrets: [knownToken] });
  assert.throws(
    () => store.tasks.save({ ...original, state: "succeeded" }),
    (error) => error instanceof StoreError && error.code === "REPLACED",
  );
  store.close();

  const restored = open(dir).tasks.get(original.id);
  assert.equal(restored.state, original.state);
  assert.equal(restored.prompt, original.prompt);
});


test("unsupported configured credentials fail visibly instead of silently bypassing masking", () => {
  for (const secret of ["s", "short-7", "REDACTED", "[REDACTED]"]) {
    const dir = temp();
    assert.throws(() => new SnapshotStore(dir, { secrets: [secret] }), (error) => error instanceof StoreError && error.code === "SECRET_CONFIG" && !error.message.includes(secret));
    assert.equal(existsSync(join(dir, "mcr.db")), false, "invalid secret fails before opening the database");
  }
});

test("exact masking handles overlapping tokens and regex metacharacters in one idempotent pass", () => {
  const secrets = ["synthetic-prefix", "synthetic-prefix-and-suffix", "meta.*+?^643"];
  const dir = temp(), store = new SnapshotStore(dir, { secrets }); stores.push(store); store.load();
  const raw = task({prompt: `Public goal.\n${secrets.join("\n")}`, output: secrets.join("\n")});
  const saved = store.tasks.save(raw);
  for (const secret of secrets) assert.equal(JSON.stringify(saved).includes(secret), false);
  assert.equal(saved.prompt.includes("-and-suffix"), false);
  assert.equal(store.tasks.safeText("metaZordinary643"), "metaZordinary643");
  assert.deepEqual(store.tasks.save(saved), saved);
});
