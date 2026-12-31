import { DatabaseSync } from "node:sqlite";
import { parseStorageJson } from "./storage-json.mjs";
// MCR-owned tasks share the evidence database, but never its retention or inferred relations (#643).
import { closeSync, constants, fstatSync, lstatSync, openSync, readSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { createHash } from "node:crypto";
import { isDeepStrictEqual } from "node:util";
import { DB_NAME, isOtherWriter, regular, StoreError } from "./database.mjs";
import { createStoragePolicy } from "./storage-secrets.mjs";
import { parseListQuery } from "./list-query.mjs";
import { clippedText } from "./record-text.mjs";

const ID = /^[a-z0-9]{8}$/;
const FILE = /^[a-z0-9]{8}\.json$/;
// Git status is bounded at 1 MiB, but its JSON records plus diff/output can occupy almost 8 MiB.
const MAX_BYTES = 8 * 1024 * 1024, MAX_BACKUP_BYTES = 4 * MAX_BYTES, MAX_MANIFEST_BYTES = 2 * 1024 * 1024, MAX_TASKS = 100000, CHUNK = 100;
const FIELDS = new Set(["id", "issue", "title", "agent", "prompt", "state", "reason", "exit", "created_at", "ended_at", "branch", "worktree", "output", "changed", "lines", "diff", "pull"]);
const COMPLETION_OBSERVERS = new Map();
const COMPLETION = /^task-finalization-([a-z0-9]{8})\.json$/;
const TERMINAL = new Set(["succeeded", "failed", "cancelled", "timeout"]);
const STATES = new Set(["queued", "running", "succeeded", "failed", "cancelled", "timeout"]);

function validate(task, expectedId = task?.id) {
  if (!task || typeof task !== "object" || Array.isArray(task) || Object.keys(task).some((key) => !FIELDS.has(key))
    || typeof task.id !== "string" || !ID.test(task.id) || task.id !== expectedId || !Number.isSafeInteger(task.issue) || task.issue < 1
    || typeof task.title !== "string" || task.title.length > 120 || typeof task.prompt !== "string" || task.prompt.length > 16000
    || typeof task.agent !== "string" || !task.agent || task.agent.length > 64 || !STATES.has(task.state)
    || typeof task.created_at !== "string" || !task.created_at || task.created_at.length > 64
    || task.worktree !== `.cache/worktrees/wb-${task.id}`
    || typeof task.branch !== "string" || !new RegExp(`^feature/wb-${task.id}-[a-z0-9]+(?:-[a-z0-9]+)*$`).test(task.branch)
    || task.branch.length > `feature/wb-${task.id}-`.length + 40) throw new StoreError("TASK_RECORD");
  return task;
}

// Bound the read itself, not just a stat before readFile. Never follow a legacy file link.
function readJson(jail, name, maxBytes = MAX_BYTES) {
  const before = regular(jail, name);
  if (!before || before.size > maxBytes) throw new StoreError("TASK_FILE");
  const fd = openSync(jail.path(name), constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = fstatSync(fd);
    if (!info.isFile() || info.nlink !== 1 || info.ino !== before.ino || info.dev !== before.dev || info.size > maxBytes) throw new StoreError("TASK_FILE");
    const chunks = []; let size = 0;
    while (size <= maxBytes) {
      const buffer = Buffer.alloc(Math.min(8192, maxBytes + 1 - size));
      const count = readSync(fd, buffer, 0, buffer.length, null);
      if (!count) break;
      chunks.push(buffer.subarray(0, count)); size += count;
    }
    if (size > maxBytes) throw new StoreError("TASK_FILE");
    try { return parseStorageJson(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); }
    catch { throw new StoreError("TASK_JSON"); }
  } finally { closeSync(fd); }
}

export function assertNoTaskFinalization(jail) {
  if (readdirSync(jail.check()).some(name => COMPLETION.test(name))) throw new StoreError("TASK_FINALIZATION_PENDING");
  const path = jail.path(DB_NAME);
  if ([...(COMPLETION_OBSERVERS.get(path) ?? [])].some(probe => probe())) throw new StoreError("TASK_FINALIZATION_PENDING");
  if (!regular(jail, DB_NAME)) return;
  const db = new DatabaseSync(path, { readOnly: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_schema WHERE type='table' AND name='workbench_tasks'").get()) return;
    // Another process cannot inspect this runner's RAM. Its durable pre-launch
    // running row is the conservative boundary until it commits or stops.
    const externalWriter = db.prepare("SELECT pid FROM writer_leases").all().some(isOtherWriter);
    if (externalWriter && db.prepare("SELECT 1 FROM workbench_tasks WHERE state='running' LIMIT 1").get()) throw new StoreError("TASK_FINALIZATION_PENDING");
  } finally { db.close(); }
}

export class TaskStore {
  #store;
  #sanitize;
  #completionProbes = new Set();
  #completionPath;
  constructor(store, { secrets = [] } = {}) {
    this.#store = store;
    this.#sanitize = createStoragePolicy({ secrets });
  }
  observePendingCompletion(probe) {
    this.#completionPath = this.#store.jail.path(DB_NAME);
    if (!COMPLETION_OBSERVERS.has(this.#completionPath)) COMPLETION_OBSERVERS.set(this.#completionPath, new Set());
    COMPLETION_OBSERVERS.get(this.#completionPath).add(probe);
    this.#completionProbes.add(probe);
  }
  close() {
    const probes = COMPLETION_OBSERVERS.get(this.#completionPath);
    for (const probe of this.#completionProbes) probes?.delete(probe);
    if (!probes?.size) COMPLETION_OBSERVERS.delete(this.#completionPath);
    this.#completionProbes.clear();
  }
  safeText(text) { return this.#sanitize(String(text)); }
  safe(raw) {
    validate(raw);
    // Producers own their existing separate budgets; no aggregate legacy-read cap.
    const task = this.#sanitize(raw);
    // Credentials in an identity/path cannot become a different valid task identity.
    return validate(task, raw.id);
  }
  #insert(task, importing = false) {
    const { db } = this.#store;
    const old = db.prepare("SELECT prompt FROM prompt_revisions WHERE task_id=?").get(task.id);
    const existing = db.prepare("SELECT id FROM workbench_tasks WHERE id=?").get(task.id);
    if (Boolean(old) !== Boolean(existing)) throw new StoreError("TASK_INTEGRITY");
    if (old && importing) throw new StoreError("TASK_CONFLICT");
    if (old && old.prompt !== task.prompt) throw new StoreError("TASK_PROMPT_CHANGED");
    const { prompt, ...payload } = task;
    db.prepare("INSERT INTO workbench_tasks VALUES(?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET issue=excluded.issue,agent=excluded.agent,state=excluded.state,created_at=excluded.created_at,payload=excluded.payload")
      .run(task.id, task.issue, task.agent, task.state, task.created_at, JSON.stringify(payload));
    if (!old) db.prepare("INSERT INTO prompt_revisions VALUES(?,?)").run(task.id, prompt);
  }
  save(raw) {
    const task = this.safe(raw);
    this.#store.write(() => this.#insert(task));
    return task;
  }
  // A completion must survive a SQLite write failure without changing its task/prompt identity.
  // One runner executes one task; keep at most one pending completion and never overwrite it.
  stageFinalization(raw) {
    const task = this.safe(raw);
    this.#checkFinalization(task);
    const { jail } = this.#store;
    this.#store.checkLayout();
    const name = `task-finalization-${task.id}.json`;
    const existing = this.pendingFinalizations();
    if (existing.some(item => item.id !== task.id || !isDeepStrictEqual(item, task))) throw new StoreError("TASK_FINALIZATION");
    const bytes = `${JSON.stringify(task)}\n`;
    if (Buffer.byteLength(bytes) > MAX_BACKUP_BYTES) throw new StoreError("TASK_LIMIT");
    if (!existing.length) jail.replace(name, bytes);
    return task;
  }
  #checkFinalization(task) {
    const previous = this.get(task.id);
    const immutable = ["id", "issue", "agent", "title", "prompt", "created_at", "branch", "worktree"];
    if (!TERMINAL.has(task.state) || !previous || immutable.some(key => previous[key] !== task[key])
      || previous.state !== "running" && !isDeepStrictEqual(previous, task)) throw new StoreError("TASK_FINALIZATION");
  }
  pendingFinalizations() {
    const { jail } = this.#store;
    this.#store.checkLayout();
    const names = readdirSync(jail.check()).filter(name => COMPLETION.test(name));
    if (names.length > 1) throw new StoreError("TASK_FINALIZATION");
    return names.map(name => {
      const task = this.safe(validate(readJson(jail, name, MAX_BACKUP_BYTES), COMPLETION.exec(name)[1]));
      this.#checkFinalization(task);
      return task;
    });
  }
  commitFinalization(raw) {
    // The journal remains intact on a failed transaction or cleanup; replay is idempotent.
    const task = this.safe(raw);
    const [pending] = this.pendingFinalizations();
    if (!pending || !isDeepStrictEqual(pending, task)) throw new StoreError("TASK_FINALIZATION");
    const saved = this.save(task);
    this.#store.jail.remove(`task-finalization-${task.id}.json`);
    return saved;
  }
  #decode(row) {
    if (!row) return null;
    if (typeof row.prompt !== "string") throw new StoreError("TASK_INTEGRITY");
    try { return validate({ ...parseStorageJson(row.payload), prompt: row.prompt }); }
    catch { throw new StoreError("TASK_INTEGRITY"); }
  }
  get(id) {
    if (typeof id !== "string" || !ID.test(id)) return null;
    this.#store.checkLayout();
    return this.#decode(this.#store.db.prepare("SELECT t.payload,p.prompt FROM workbench_tasks t LEFT JOIN prompt_revisions p ON p.task_id=t.id WHERE t.id=?").get(id));
  }
  all() {
    this.#store.checkLayout();
    return this.#store.db.prepare("SELECT t.payload,p.prompt FROM workbench_tasks t LEFT JOIN prompt_revisions p ON p.task_id=t.id ORDER BY t.created_at DESC,t.id").all().map((row) => this.#decode(row));
  }
  // Metadata only: filter/count before paging; never select prompt/output/diff values for the response.
  page(params, { finalizing = [] } = {}) {
    const query = parseListQuery("tasks", params);
    this.#store.checkLayout();
    if (finalizing.length > 1 || finalizing.some(id => !ID.test(id))) throw new StoreError("TASK_FINALIZATION");
    const overlay = finalizing.length ? "CASE WHEN id = ? THEN 'finalizing' ELSE state END" : "state";
    const source = `WITH tasks AS (SELECT *, ${overlay} AS visible_state FROM workbench_tasks)`;
    const where = [], values = [...finalizing];
    if (query.q) {
      const term = `%${query.q.replace(/[\\%_]/g, "\\$&")}%`;
      const number = /^#?([0-9]+)$/.exec(query.q)?.[1];
      where.push("(json_extract(payload,'$.title') LIKE ? ESCAPE '\\' OR id = ? OR issue = ?)");
      values.push(term, query.q, number ? Number(number) : -1);
    }
    if (query.state.length) { where.push(`visible_state IN (${query.state.map(() => "?").join(",")})`); values.push(...query.state); }
    if (query.agent !== "all") { where.push("agent = ?"); values.push(query.agent); }
    const predicate = where.length ? ` WHERE ${where.join(" AND ")}` : "";
    const db = this.#store.db;
    const total = db.prepare("SELECT COUNT(*) AS n FROM workbench_tasks").get().n;
    const matching = db.prepare(`${source} SELECT COUNT(*) AS n FROM tasks${predicate}`).get(...values).n;
    const pages = Math.ceil(matching / query.size), page = pages ? Math.min(query.page, pages) : 1;
    const sort = { updated: "created_at", number: "issue", title: "json_extract(payload,'$.title')" }[query.sort];
    const direction = query.direction === "asc" ? "ASC" : "DESC";
    const items = db.prepare(`${source} SELECT id, issue, agent, visible_state AS state, created_at, json_extract(payload,'$.title') AS title, json_extract(payload,'$.branch') AS branch,
      json_extract(payload,'$.ended_at') AS ended_at, json_extract(payload,'$.lines.product') AS product_lines,
      json_extract(payload,'$.lines.tests') AS test_lines, json_extract(payload,'$.lines.docs') AS doc_lines
      FROM tasks${predicate} ORDER BY ${sort} ${direction}, id ASC LIMIT ? OFFSET ?`)
      .all(...values, query.size, (page - 1) * query.size).map(row => ({
        id: row.id, title: clippedText(row.title), number: row.issue, issue: row.issue, agent: clippedText(row.agent, 64), state: row.state, at: clippedText(row.created_at, 40), branch: clippedText(row.branch, 100),
        truncated: clippedText(row.title) !== row.title,
        ended_at: row.ended_at ? clippedText(row.ended_at, 40) : null,
        lines: { product: Number.isSafeInteger(row.product_lines) && row.product_lines >= 0 ? row.product_lines : null,
          tests: Number.isSafeInteger(row.test_lines) && row.test_lines >= 0 ? row.test_lines : null,
          docs: Number.isSafeInteger(row.doc_lines) && row.doc_lines >= 0 ? row.doc_lines : null },
        target: { kind: "task", id: row.id },
      }));
    return { available: true, items, total, matching, pages, page, size: query.size, query,
      quality: { scope: "instance-local task metadata", complete: true, causes: [] } };
  }
  importLegacy() {
    const store = this.#store, { db, jail } = store;
    const progress = (name) => db.prepare("SELECT * FROM import_progress WHERE name=?").get(name);
    if (progress("legacy_tasks")?.complete) return;
    const directory = lstatSync(jail.path("tasks"), { throwIfNoEntry: false });
    if (directory && (!directory.isDirectory() || directory.isSymbolicLink())) throw new StoreError("TASK_DIRECTORY");
    const names = directory ? readdirSync(jail.path("tasks")).filter((name) => FILE.test(name)).sort() : [];
    if (names.length > MAX_TASKS) throw new StoreError("TASK_LIMIT");
    // An identity cannot be renamed to a marker; reject it before any manifest/path write.
    if (names.some((name) => this.safeText(name) !== name)) throw new StoreError("TASK_RECORD");
    if (!progress("legacy_tasks")) store.write(() => db.prepare("INSERT INTO import_progress(name,complete,backup) VALUES('legacy_tasks',?,?)")
      .run(Number(names.length === 0), names.length ? `tasks-backup-${Date.now()}` : null));
    if (progress("legacy_tasks").complete) return;
    const folder = progress("legacy_tasks").backup;
    if (!/^tasks-backup-\d+$/.test(folder)) throw new StoreError("IMPORT_PATH");
    jail.mkdirs(join(folder, "tasks"));
    const manifestPath = join(folder, "manifest.json");
    if (!regular(jail, manifestPath)) {
      if (progress("legacy_tasks").cursor || progress("tasks_backup")?.complete || progress("tasks_manifest")?.complete) throw new StoreError("TASK_MANIFEST");
      jail.replace(manifestPath, JSON.stringify(names));
    }
    const manifest = readJson(jail, manifestPath, MAX_MANIFEST_BYTES);
    if (!Array.isArray(manifest) || !manifest.length || manifest.length > MAX_TASKS || !manifest.every((name) => typeof name === "string" && FILE.test(name))
      || new Set(manifest).size !== manifest.length || manifest.some((name) => this.safeText(name) !== name)) throw new StoreError("TASK_MANIFEST");
    const hash = createHash("sha256").update(JSON.stringify(manifest)).digest("hex"), savedManifest = progress("tasks_manifest");
    if (savedManifest && (savedManifest.cursor !== manifest.length || savedManifest.backup !== hash)) throw new StoreError("TASK_MANIFEST");
    if (!savedManifest) store.write(() => db.prepare("INSERT INTO import_progress(name,cursor,complete,backup) VALUES('tasks_manifest',?,1,?)").run(manifest.length, hash));
    if (!progress("tasks_backup")?.complete) {
      for (const name of manifest) {
        const target = join(folder, "tasks", name);
        if (regular(jail, target)) { validate(readJson(jail, target, MAX_BACKUP_BYTES), name.slice(0, -5)); continue; }
        const raw = validate(readJson(jail, join("tasks", name)), name.slice(0, -5));
        // Sanitize BEFORE writing the backup: no transient raw-secret copy is created.
        const bytes = `${JSON.stringify(this.safe(raw))}\n`;
        if (Buffer.byteLength(bytes) > MAX_BACKUP_BYTES) throw new StoreError("TASK_LIMIT");
        jail.replace(target, bytes);
      }
      store.write(() => db.prepare("INSERT OR REPLACE INTO import_progress(name,complete) VALUES('tasks_backup',1)").run());
    }
    let cursor = progress("legacy_tasks").cursor;
    if (!Number.isSafeInteger(cursor) || cursor < 0 || cursor > manifest.length) throw new StoreError("TASK_MANIFEST");
    do {
      const records = []; let end = cursor, bytes = 0;
      while (end < Math.min(cursor + CHUNK, manifest.length)) {
        const name = manifest[end];
        const task = this.safe(validate(readJson(jail, join(folder, "tasks", name), MAX_BACKUP_BYTES), name.slice(0, -5)));
        const size = Buffer.byteLength(JSON.stringify(task));
        if (records.length && bytes + size > MAX_BYTES) break;
        records.push(task); bytes += size; end++;
      }
      store.write(() => {
        for (const task of records) this.#insert(task, true);
        db.prepare("UPDATE import_progress SET cursor=?,complete=? WHERE name='legacy_tasks'").run(end, Number(end === manifest.length));
      });
      cursor = end;
    } while (cursor < manifest.length);
  }
}
