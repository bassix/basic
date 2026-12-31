import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync } from "node:child_process";
import { linkSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore, StoreError } from "../store.mjs";
import { backupDatabase, checkDatabase, restoreDatabase } from "../db-tool.mjs";
import { SCHEMA_VERSION } from "../database.mjs";
import { createTaskRunner } from "../workbench/tasks.mjs";

const dirs = [], stores = [];
const temp = () => { const dir = mkdtempSync(join(tmpdir(), "mcr-task-import-")); dirs.push(dir); return dir; };
const id = (n) => n.toString(36).padStart(8, "0");
const task = (n, extra = {}) => ({ id: id(n), issue: 643, title: "Legacy task", agent: "codex", prompt: `Task ${n}\r\nOriginal prompt.`, state: "succeeded", created_at: "2026-11-06T10:00:00.000Z", branch: `feature/wb-${id(n)}-migration`, worktree: `.cache/worktrees/wb-${id(n)}`, output: "Done", changed: [], lines: null, ...extra });
const legacy = (dir, records) => {
  mkdirSync(join(dir, "tasks"), { recursive: true, mode: 0o700 });
  for (const record of records) writeFileSync(join(dir, "tasks", `${record.id}.json`), JSON.stringify(record), { mode: 0o600 });
};
const load = (dir, options) => { const store = new SnapshotStore(dir, options); stores.push(store); store.load(); return store; };
const backups = (dir) => readdirSync(dir).filter((name) => name.startsWith("tasks-backup-"));
after(() => { for (const store of stores) store.close(); for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

test("legacy task migration preserves IDs, prompts and PR links, backs up first and never reapplies stale originals", () => {
  const dir = temp();
  const records = [task(1), task(2, { state: "running" }), task(3, { pull: { number: 93, url: "https://git.example.invalid/o/r/pulls/93" } })];
  legacy(dir, records);
  const original = readFileSync(join(dir, "tasks", `${id(1)}.json`));
  const store = load(dir);
  assert.deepEqual(store.tasks.get(id(3)), records[2]);
  assert.equal(store.db.prepare("SELECT complete FROM import_progress WHERE name='tasks_backup'").get().complete, 1);
  assert.equal(backups(dir).length, 1);
  assert.equal(statSync(join(dir, backups(dir)[0], "tasks", `${id(1)}.json`)).mode & 0o777, 0o600);
  assert.deepEqual(readFileSync(join(dir, "tasks", `${id(1)}.json`)), original);
  const runner = createTaskRunner({ store, root: "/repo", issueState: async () => "open", worktrees: {}, startProcess: () => {}, redact: (text) => ({ text }) });
  assert.deepEqual([runner.get(id(2)).state, runner.get(id(2)).reason], ["failed", "service restarted"]);
  assert.equal(runner.get(id(2)).prompt, records[1].prompt);
  store.tasks.save({ ...records[0], state: "failed", reason: "Newer state" });
  store.close();
  legacy(dir, [task(4)]);
  const again = load(dir);
  assert.equal(again.tasks.all().length, 3);
  assert.equal(again.tasks.get(id(1)).reason, "Newer state");
  assert.equal(again.tasks.get(id(2)).state, "failed");
  assert.equal(again.tasks.get(id(4)), null, "completed import does not resurrect or adopt later legacy files");
  assert.equal(backups(dir).length, 1);
});

test("an interrupted task import resumes only committed chunks from its sanitized backup", () => {
  const dir = temp(); legacy(dir, Array.from({ length: 205 }, (_, n) => task(n)));
  const failed = new SnapshotStore(dir), safe = failed.tasks.safe.bind(failed.tasks);
  failed.tasks.safe = (value) => {
    if (value.id === id(150) && failed.db.prepare("SELECT complete FROM import_progress WHERE name='tasks_backup'").get()?.complete) throw new Error("simulated interruption");
    return safe(value);
  };
  assert.throws(() => failed.load(), /simulated interruption/);
  const db = new DatabaseSync(join(dir, "mcr.db"), { readOnly: true });
  assert.equal(db.prepare("SELECT count(*) n FROM workbench_tasks").get().n, 100);
  assert.equal(db.prepare("SELECT count(*) n FROM prompt_revisions").get().n, 100);
  assert.equal(db.prepare("SELECT cursor FROM import_progress WHERE name='legacy_tasks'").get().cursor, 100);
  db.close();
  const store = load(dir);
  assert.equal(store.tasks.all().length, 205);
  assert.equal(statSync(join(dir, "mcr.db-wal")).size, 0, "idle startup checkpoint releases the import WAL");
  assert.equal(store.db.prepare("SELECT complete FROM import_progress WHERE name='legacy_tasks'").get().complete, 1);
  assert.equal(store.tasks.get(id(150)).prompt, task(150).prompt);
  store.close();
  assert.equal(load(dir).tasks.all().length, 205);
  assert.equal(backups(dir).length, 1);
});

test("a changed import manifest fails without dropping committed tasks and resumes after repair", () => {
  const dir = temp(); legacy(dir, Array.from({ length: 205 }, (_, n) => task(n)));
  const failed = new SnapshotStore(dir), safe = failed.tasks.safe.bind(failed.tasks);
  failed.tasks.safe = (record) => {
    if (record.id === id(150) && failed.db.prepare("SELECT complete FROM import_progress WHERE name='tasks_backup'").get()?.complete) throw new Error("interrupted");
    return safe(record);
  };
  assert.throws(() => failed.load(), /interrupted/);
  const manifest = join(dir, backups(dir)[0], "manifest.json"), original = readFileSync(manifest);
  writeFileSync(manifest, JSON.stringify(JSON.parse(original).slice(0, 100)));
  assert.throws(() => load(dir), { code: "TASK_MANIFEST" });
  const db = new DatabaseSync(join(dir, "mcr.db"), { readOnly: true });
  assert.equal(db.prepare("SELECT count(*) n FROM workbench_tasks").get().n, 100);
  db.close();
  writeFileSync(manifest, original);
  assert.equal(load(dir).tasks.all().length, 205);
});

test("an incomplete task/prompt pair is detected by the repository and database integrity tool", () => {
  const dir = temp(), store = load(dir), record = task(1);
  const { prompt, ...payload } = record;
  store.db.prepare("INSERT INTO workbench_tasks VALUES(?,?,?,?,?,?)").run(record.id, record.issue, record.agent, record.state, record.created_at, JSON.stringify(payload));
  assert.throws(() => store.tasks.all(), { code: "TASK_INTEGRITY" });
  assert.throws(() => store.tasks.save({ ...payload, prompt }), { code: "TASK_INTEGRITY" });
  assert.throws(() => checkDatabase(dir), { code: "INTEGRITY" });
});

test("an incomplete backup imports no rows and can restart after a broken source is repaired", () => {
  const dir = temp(); legacy(dir, [task(1), task(2)]);
  writeFileSync(join(dir, "tasks", `${id(2)}.json`), "{broken");
  assert.throws(() => load(dir), { code: "TASK_JSON" });
  const db = new DatabaseSync(join(dir, "mcr.db"), { readOnly: true });
  assert.equal(db.prepare("SELECT count(*) n FROM workbench_tasks").get().n, 0);
  db.close();
  legacy(dir, [task(2)]);
  assert.equal(load(dir).tasks.all().length, 2);
  assert.equal(backups(dir).length, 1);
});

test("legacy credentials are scrubbed before any new backup or SQLite write; original inputs remain untouched", async () => {
  const dir = temp(), password = "synthetic-task-import-password-643", opaque = "opaque-known-mcr643-canary-value";
  legacy(dir, [task(1, { prompt: `Allowed prose\npassword=${password}\n${opaque}\n${JSON.stringify({ password })}`, output: JSON.stringify({ token: password }), diff: `+ ${JSON.stringify({ qaPassword: password, token: opaque })}` })]);
  const original = readFileSync(join(dir, "tasks", `${id(1)}.json`));
  const store = load(dir, { secrets: [opaque] });
  await backupDatabase(dir, "migrated-tasks.db", { secrets: [opaque] });
  const folder = backups(dir)[0];
  for (const name of ["mcr.db", "mcr.db-wal", "mcr.db-shm", "migrated-tasks.db", join(folder, "manifest.json"), join(folder, "tasks", `${id(1)}.json`)]) {
    const bytes = readFileSync(join(dir, name));
    for (const secret of [password, opaque]) assert.equal(bytes.includes(Buffer.from(secret)), false, name);
  }
  assert.ok(store.tasks.get(id(1)).prompt.startsWith("Allowed prose"));
  assert.deepEqual(readFileSync(join(dir, "tasks", `${id(1)}.json`)), original);
});

test("malformed identities, unsafe paths, oversized/invalid UTF-8 files and linked inputs fail visibly", () => {
  const cases = [
    { transform: (t) => ({ ...t, id: "other001" }), code: "TASK_RECORD" },
    { transform: (t) => ({ ...t, worktree: "../../outside" }), code: "TASK_RECORD" },
    { transform: (t) => ({ ...t, branch: "--upload-pack=bad" }), code: "TASK_RECORD" },
    { transform: (t) => ({ ...t, state: "invented" }), code: "TASK_RECORD" },
    { bytes: Buffer.from([0xff]), code: "TASK_JSON" },
    { bytes: Buffer.alloc(8 * 1024 * 1024 + 1), code: "TASK_FILE" },
  ];
  for (const item of cases) {
    const dir = temp(); legacy(dir, [task(1)]);
    writeFileSync(join(dir, "tasks", `${id(1)}.json`), item.bytes ?? JSON.stringify(item.transform(task(1))));
    assert.throws(() => load(dir), (error) => error instanceof StoreError && error.code === item.code);
  }
  for (const link of [linkSync, symlinkSync]) {
    const dir = temp(); legacy(dir, []);
    const outside = join(dir, "outside.json"); writeFileSync(outside, JSON.stringify(task(1)));
    link(outside, join(dir, "tasks", `${id(1)}.json`));
    assert.throws(() => load(dir), (error) => error instanceof StoreError);
    assert.equal(JSON.parse(readFileSync(outside)).id, id(1));
  }
});

test("a schema-1 database and its backup still restore, then upgrade without changing existing evidence", async () => {
  const dir = temp(), store = load(dir);
  store.publish({ content: { marker: "preserve" }, contentHash: "same", publishedAt: "2026-11-06T10:00:00Z" });
  store.close();
  const db = new DatabaseSync(join(dir, "mcr.db"));
  db.exec("DROP TABLE log_history_rollups; DROP TABLE log_history_files; DROP TABLE log_history_events; DROP TABLE log_history_state; DROP TABLE prompt_revisions; DROP TABLE workbench_tasks; DELETE FROM schema_migrations WHERE version>1; DELETE FROM import_progress WHERE name IN ('legacy_tasks','tasks_backup'); PRAGMA user_version=1");
  db.close();
  assert.equal((await backupDatabase(dir, "schema-one.db")).schema_version, 1);
  const migrated = load(dir);
  assert.equal(checkDatabase(dir).schema_version, SCHEMA_VERSION);
  assert.equal(migrated.current.marker, "preserve");
  migrated.close();
  assert.equal(restoreDatabase(dir, "schema-one.db").schema_version, 1);
  const again = load(dir);
  assert.equal(again.current.marker, "preserve");
  assert.deepEqual(again.db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((r) => r.version), Array.from({ length: SCHEMA_VERSION }, (_, index) => index + 1));
});

test("a real process crash recovers a committed running task with the same immutable prompt", () => {
  const dir = temp();
  const source = `
    import {SnapshotStore} from ${JSON.stringify(new URL("../store.mjs", import.meta.url).href)};
    import {createTaskRunner} from ${JSON.stringify(new URL("../workbench/tasks.mjs", import.meta.url).href)};
    const store=new SnapshotStore(${JSON.stringify(dir)}); store.load();
    const runner=createTaskRunner({store,root:'/repo',issueState:async()=>'open',worktrees:{create:async()=>{}},startProcess:()=>({done:new Promise(()=>{}),cancel(){},output:()=>''}),redact:text=>({text}),makeId:()=>'crash643'});
    await runner.start({issue:643,title:'Crash recovery',prompt:'Persist this prompt.',agent:'codex'});
    process.exit(0);
  `;
  execFileSync(process.execPath, ["--input-type=module", "-e", source], { env: { PATH: process.env.PATH }, stdio: "pipe" });
  const store = load(dir);
  const runner = createTaskRunner({ store, root: "/repo", issueState: async () => "open", worktrees: {}, startProcess: () => {}, redact: (text) => ({ text }) });
  assert.equal(runner.get("crash643").state, "failed");
  assert.equal(runner.get("crash643").reason, "service restarted");
  assert.equal(store.tasks.get("crash643").prompt, "Persist this prompt.");
});
