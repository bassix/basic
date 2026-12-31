import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { execFileSync, spawn } from "node:child_process";
import { once } from "node:events";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";
import { Collector } from "../collector.mjs";
import { backupDatabase, checkDatabase, restoreDatabase } from "../db-tool.mjs";
import { createHandler } from "../http.mjs";
import { SCHEMA_VERSION } from "../database.mjs";

const dirs = [], stores = [];
const temp = () => { const dir = mkdtempSync(join(tmpdir(), "mcr-sqlite-")); dirs.push(dir); return dir; };
const load = (dir) => { const s = new SnapshotStore(dir); s.load(); stores.push(s); return s; };
const publish = (s, n) => s.publish({ content: { marker: n, sources: [{ id: "git", status: "fresh" }], summary: { count: n } }, contentHash: `hash-${n}`, publishedAt: new Date().toISOString() });
after(() => { for (const s of stores) s.close(); for (const dir of dirs) rmSync(dir, { recursive: true, force: true }); });

test("schema is numbered, indexed, transactional and enforces foreign keys", () => {
  const s = load(temp());
  assert.equal(s.db.prepare("PRAGMA user_version").get().user_version, SCHEMA_VERSION);
  assert.equal(s.db.prepare("PRAGMA foreign_keys").get().foreign_keys, 1);
  assert.equal(s.db.prepare("PRAGMA journal_mode").get().journal_mode, "wal");
  assert.equal(s.db.prepare("PRAGMA synchronous").get().synchronous, 1);
  assert.equal(s.db.prepare("PRAGMA busy_timeout").get().timeout, 3000);
  assert.equal(s.db.prepare("PRAGMA journal_size_limit").get().journal_size_limit, 16 * 1024 * 1024);
  assert.deepEqual(s.db.prepare("SELECT version FROM schema_migrations ORDER BY version").all().map((row) => row.version), [1, 2, 3]);
  assert.throws(() => s.db.prepare("INSERT INTO snapshot_sources VALUES(99,'git','fresh',NULL)").run(), /FOREIGN KEY/);
  assert.throws(() => s.write(() => { s.insertEvent({ id: "rolled-back" }); throw new Error("abort"); }), /abort/);
  assert.equal(s.eventsAfter(null, 10).length, 0);
  publish(s, 1);
  assert.equal(s.db.prepare("SELECT status FROM snapshot_sources WHERE source=?").get("git").status, "fresh");
  s.saveSources({ gitea: { last_success_at: new Date().toISOString(), data: { issues: [{ number: 639, state: "open", updated_at: "2026-11-05", title: "SQLite" }] } } });
  s.saveSources({});
  s.saveSources({ gitea: { data: null, last_success_at: "2026-11-05T10:00:00Z" } });
  assert.equal(s.db.prepare("SELECT status FROM source_records WHERE source=? AND kind=? AND id=?").get("gitea", "issues", "639").status, "open");
  assert.ok(s.restoredSources.gitea);
  assert.equal(s.restoredSources.gitea.data.issues[0].number, 639, "an unavailable source cannot erase its persisted evidence");
});

test("legacy migration resumes committed chunks, preserves identities and originals, and runs once", () => {
  const dir = temp();
  mkdirSync(join(dir, "snapshots"));
  for (let revision = 1; revision <= 205; revision++) writeFileSync(join(dir, "snapshots", `${revision}.json`), JSON.stringify({ revision, content_hash: `h-${revision}`, published_at: "2026-11-05T10:00:00Z", sources: [] }));
  const legacy = {
    "latest.json": { revision: 205 }, "seen.json": ["known"],
    "sources.json": { git: { data: { head: "abc" }, last_success_at: "2026-11-05T10:00:00Z" }, gitea: { data: { issues: [{ number: 639, state: "open" }] } } },
    "history.json": [{ revision: 7, published_at: "2026-11-05T10:00:00Z", summary: { merges: 4 } }],
    "retention.json": { events_rotated_total: 23 },
  };
  for (const [name, value] of Object.entries(legacy)) writeFileSync(join(dir, name), JSON.stringify(value));
  writeFileSync(join(dir, "events.jsonl"), '{"id":"known","kind":"log"}\n{broken\n{"id":"event-two"}\n');
  const failed = new SnapshotStore(dir), insert = failed.insertSnapshot.bind(failed);
  failed.insertSnapshot = (...args) => { if (args[0].revision === 151) throw new Error("interrupted"); return insert(...args); };
  assert.throws(() => failed.load(), /interrupted/);
  const db = new DatabaseSync(join(dir, "mcr.db"));
  assert.equal(db.prepare("SELECT count(*) n FROM snapshots").get().n, 100);
  assert.equal(db.prepare("SELECT cursor FROM import_progress WHERE name='snapshots'").get().cursor, 100);
  db.close();
  const s = load(dir);
  assert.equal(s.current.revision, 205);
  assert.equal(s.highestRevision, 205);
  assert.equal(s.db.prepare("SELECT count(*) n FROM snapshots").get().n, 205);
  assert.deepEqual(s.events.map((e) => e.id), ["known", "event-two"]);
  assert.deepEqual(s.addEvents([{ id: "known" }]), []);
  assert.equal(s.eventsRotatedTotal, 23);
  assert.equal(s.history[0].revision, 7);
  assert.equal(s.db.prepare("SELECT value FROM history_values WHERE revision=7 AND metric='merges'").get().value, 4);
  assert.equal(s.db.prepare("SELECT status FROM source_records WHERE source='gitea' AND kind='issues' AND id='639'").get().status, "open");
  assert.equal(s.restoredSources.git.data.head, "abc");
  const backup = readdirSync(dir).filter((name) => name.startsWith("legacy-backup-"));
  assert.equal(backup.length, 1);
  for (const name of [...Object.keys(legacy), "events.jsonl", "snapshots/7.json"]) assert.deepEqual(readFileSync(join(dir, backup[0], name)), readFileSync(join(dir, name)));
  s.close();
  const again = load(dir);
  assert.equal(again.db.prepare("SELECT count(*) n FROM snapshots").get().n, 205);
  assert.equal(again.events.length, 2);
  assert.equal(again.history.length, 1);
  assert.equal(readdirSync(dir).filter((name) => name.startsWith("legacy-backup-")).length, 1);
  publish(again, 206);
  assert.equal(again.current.revision, 206);
});

test("a credential change rechecks evidence and replaces stale leases from the same PID and a gone PID", async () => {
  const child = spawn(process.execPath, ["-e", ""]);
  await once(child, "exit");
  const dir = temp(), first = load(dir);
  const insert = first.db.prepare("INSERT INTO writer_leases VALUES(?,?,?)");
  for (const [id, pid] of [["previous", process.pid], ["older", process.pid], ["gone", child.pid]]) {
    insert.run(id, pid, new Date().toISOString());
  }
  first.close();
  const next = new SnapshotStore(dir, { secrets: ["synthetic-policy-change"] });
  stores.push(next);
  next.load();
  assert.deepEqual(next.db.prepare("SELECT id FROM writer_leases").all().map(row => row.id), [next.leaseId]);
});

test("backup is consistent with WAL writes; restore validates and refuses active writers", async (t) => {
  const dir = temp(), s = load(dir);
  publish(s, 1);
  for (const name of ["mcr.db-wal", "mcr.db-shm", "../outside.db", "maintenance.lock"]) await assert.rejects(async () => backupDatabase(dir, name));
  const result = await backupDatabase(dir, "saved.db");
  assert.deepEqual(result, { file: "saved.db", integrity: "ok", schema_version: SCHEMA_VERSION });
  assert.equal(statSync(join(dir, "saved.db")).mode & 0o777, 0o600);
  publish(s, 2);
  const child = spawn(process.execPath, ["-e", "setInterval(() => {}, 1000)"]);
  t.after(() => { if (child.exitCode === null && !child.signalCode) child.kill(); });
  await once(child, "spawn");
  s.db.prepare("INSERT INTO writer_leases VALUES(?,?,?)").run("external", child.pid, new Date().toISOString());
  const changed = new SnapshotStore(dir, { secrets: ["synthetic-policy-change"] });
  stores.push(changed);
  assert.throws(() => changed.load(), { code: "WRITER_RUNNING" });
  load(dir).close(); // A cache hit must still preserve the other process's lease.
  assert.throws(() => restoreDatabase(dir, "saved.db"), { code: "WRITER_RUNNING" });
  assert.equal(s.current.revision, 2);
  assert.equal(existsSync(join(dir, "maintenance.lock")), false);
  writeFileSync(join(dir, "broken.db"), "not a database");
  assert.throws(() => restoreDatabase(dir, "broken.db"));
  const exited = once(child, "exit");
  child.kill();
  await exited;
  s.db.prepare("INSERT INTO writer_leases VALUES(?,?,?)").run("previous", process.pid, new Date().toISOString());
  s.close();
  restoreDatabase(dir, "saved.db");
  const restored = load(dir);
  assert.equal(restored.current.revision, 1);
  assert.deepEqual(checkDatabase(dir), { integrity: "ok", schema_version: SCHEMA_VERSION });
  const cli = execFileSync(process.execPath, [new URL("../db-tool.mjs", import.meta.url).pathname, "check", dir], { encoding: "utf8" });
  assert.equal(JSON.parse(cli).integrity, "ok");
});

test("explicit forced restore replaces atomically and old store rejects further writes", async () => {
  const dir = temp(), s = load(dir);
  publish(s, 1);
  await backupDatabase(dir, "saved.db");
  publish(s, 2);
  restoreDatabase(dir, "saved.db", { forceRunningWriter: true });
  assert.throws(() => publish(s, 3), { code: "REPLACED" });
  s.close();
  assert.equal(load(dir).current.revision, 1);
});

test("a separate writer holds transactions open while concurrent readers see consistent committed revisions", { timeout: 10000 }, async (t) => {
  const dir = temp();
  const child = spawn(process.execPath, ["--input-type=module", "-e", `
    import { SnapshotStore } from ${JSON.stringify(new URL("../store.mjs", import.meta.url).href)};
    const s = new SnapshotStore(${JSON.stringify(dir)}); s.load();
    for (let n=1; n<=8; n++) {
      s.publish({content:{n},contentHash:String(n),publishedAt:new Date().toISOString()});
      s.db.exec('BEGIN IMMEDIATE');
      s.db.prepare('UPDATE store_state SET events_rotated_total=?').run(n);
      const ack = new Promise(resolve => process.once('message', resolve));
      process.send({revision:n}); await ack; s.db.exec('COMMIT');
    }
    s.close(); process.disconnect();
  `], { stdio: ["ignore", "ignore", "pipe", "ipc"] });
  t.after(() => { if (child.exitCode === null) child.kill("SIGKILL"); });
  const exited = once(child, "exit");
  for (let n = 1; n <= 8; n++) {
    const [message] = await once(child, "message");
    assert.equal(message.revision, n);
    for (let reader = 0; reader < 3; reader++) {
      const db = new DatabaseSync(join(dir, "mcr.db"), { readOnly: true });
      try {
        const state = db.prepare("SELECT current_revision,events_rotated_total FROM store_state").get();
        assert.equal(state.current_revision, n);
        assert.equal(state.events_rotated_total, n - 1, "uncommitted writer changes are invisible; reads complete before writer commit");
        assert.equal(JSON.parse(db.prepare("SELECT payload FROM snapshots WHERE revision=?").get(n).payload).n, n);
      } finally { db.close(); }
    }
    child.send("commit");
  }
  assert.equal((await exited)[0], 0);
});

test("synthetic credentials through collector/store never reach DB, WAL, SHM, snapshots or backup (#546)", async () => {
  const dir = temp(), s = load(dir);
  const token = ["ghp", "639SecretCanaryABCDEFGHIJKLMNOP"].join("_"), password = "qa639SyntheticPasswordCanary";
  const collector = new Collector({ store: s, intervalS: 30, adapters: [{ id: "git", run: async () => ({ data: { head: "abc", token, qa_password: password, description: `Authorization: Bearer ${token}; password=${password}` } }) }] });
  await collector.runCycle("start");
  s.addEvents([{ id: "baseline" }]);
  s.addEvents([{ id: "canary-event", title: `token=${token} password=${password}` }]);
  await backupDatabase(dir, "canary-backup.db");
  for (const name of ["mcr.db", "mcr.db-wal", "mcr.db-shm", "canary-backup.db"]) {
    const bytes = readFileSync(join(dir, name));
    for (const canary of [token, password]) assert.equal(bytes.includes(Buffer.from(canary)), false, name);
  }
  for (const canary of [token, password]) assert.equal(JSON.stringify(collector.view()).includes(canary), false);
  assert.equal(s.current.local.head, "abc", "permitted evidence survives masking");
});

test("static jail cannot deliver SQLite files, renamed links or legacy backups", async () => {
  const dir = temp(), frontend = join(dir, "frontend"), data = join(dir, "data");
  mkdirSync(frontend);
  const s = load(data);
  publish(s, 1);
  await backupDatabase(data, "saved.db");
  symlinkSync(join(data, "mcr.db"), join(frontend, "db.json"));
  symlinkSync(data, join(frontend, "storage"));
  const handler = createHandler({ collector: {}, frontendDir: frontend, port: 1 });
  for (const path of ["/mcr.db", "/mcr.db-wal", "/mcr.db-shm", "/saved.db", "/db.json", "/storage/saved.db", "/storage/latest.json", "/%2e%2e%2fdata%2fmcr.db"]) {
    let status;
    await handler({ method: "GET", url: path, headers: { host: "127.0.0.1:1" } }, { writeHead: (code) => { status = code; }, end: () => {} });
    assert.equal(status, 404, path);
  }
});

test("static serving excludes private state even when the data directory is configured inside the frontend", async () => {
  const frontend = temp(), data = join(frontend, "private-state"), s = load(data);
  writeFileSync(join(data, "legacy.json"), '{"private":"never deliver"}');
  const handler = createHandler({ collector: { store: s }, frontendDir: frontend, port: 1 });
  let status;
  await handler({ method: "GET", url: "/private-state/legacy.json", headers: { host: "127.0.0.1:1" } }, { writeHead: (code) => { status = code; }, end: () => {} });
  assert.equal(status, 404);
});

test("default DB, companions and backups stay excluded from Git and Docker build contexts", () => {
  const root = new URL("../../../", import.meta.url);
  const paths = ["mcr/var/mcr.db", "mcr/var/mcr.db-wal", "mcr/var/mcr.db-shm", "mcr/var/backup.db", "mcr/var/legacy-backup-1/latest.json"];
  const ignored = execFileSync("git", ["check-ignore", "--no-index", ...paths], { cwd: root, encoding: "utf8" }).trim().split("\n");
  assert.deepEqual(ignored, paths);
  const dockerignore = readFileSync(new URL(".dockerignore", root), "utf8");
  assert.match(dockerignore, /^mcr\/$/m);
  assert.match(dockerignore, /^\*\*\/var\/$/m);
});
