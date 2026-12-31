// Private SQLite store: immutable evidence and separate MCR-owned bookkeeping (#439/#639).
import { lstatSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { DB_NAME, SCHEMA_VERSION, StoreError, storageJail, regular, openDatabase, publishLease, transaction } from "./database.mjs";
import { importLegacy, LEGACY_FILES } from "./store-migration.mjs";
import { createStoragePolicy, isMaskableSecret } from "./storage-secrets.mjs";
import { TaskStore } from "./task-store.mjs";
import { assertSafeEvidence, evidencePolicyKey, EVIDENCE_POLICY } from "./evidence-audit.mjs";
export { StoreError } from "./database.mjs";
const DAY_MS = 86400000, MAX_HISTORY = 2000, HISTORY_STEP_MS = 300000;
export const BATCH_SIZE = 100;

export class SnapshotStore {
  #sanitize;
  #secrets;
  constructor(dataDir, { maxRevisions = 500, maxAgeDays = 14, maxEvents = 5000, maxSeen = 20000, secrets = [] } = {}) {
    if (secrets.some((value) => value !== undefined && value !== null && value !== "" && !isMaskableSecret(value))) throw new StoreError("SECRET_CONFIG");
    this.dataDir = dataDir;
    this.tmpDir = join(dataDir, "tmp");
    this.jail = storageJail(dataDir);
    this.limits = { maxRevisions, maxAgeMs: maxAgeDays * DAY_MS, maxEvents, maxSeen };
    this.pruned = { snapshots: 0, events: 0 };
    this.current = null;
    this.highestRevision = 0;
    this.schemaVersion = SCHEMA_VERSION;
    this.#sanitize = createStoragePolicy({ secrets });
    this.#secrets = [...secrets];
    this.tasks = new TaskStore(this, { secrets });
  }
  safe(value) { return this.#sanitize(value); }
  safeSource(value) {
    const safe = this.safe(value);
    const identities = new Set(["id", "number", "tag", "name", "content_hash", "merge_sha", "head_sha", "closed_at"]);
    const verify = (raw, masked) => {
      if (!raw || typeof raw !== "object") return;
      if (!masked || typeof masked !== "object" || Array.isArray(raw) !== Array.isArray(masked)) throw new StoreError("IDENTITY");
      for (const [key, item] of Object.entries(raw)) {
        if (identities.has(key) && (typeof item === "string" || typeof item === "number") && item !== masked?.[key]) throw new StoreError("IDENTITY");
        if (item && typeof item === "object") verify(item, masked?.[key]);
      }
    };
    verify(value, safe);
    return safe;
  }
  checkLayout() {
    this.jail.check();
    for (const name of ["snapshots", "tmp"]) {
      const info = lstatSync(this.jail.path(name), { throwIfNoEntry: false });
      if (info && (!info.isDirectory() || info.isSymbolicLink())) throw new StoreError(info.isSymbolicLink() ? "SYMLINK" : "NOT_DIR");
    }
    for (const name of [...LEGACY_FILES, DB_NAME, `${DB_NAME}-wal`, `${DB_NAME}-shm`]) regular(this.jail, name);
    if (this.identity && regular(this.jail, DB_NAME)?.ino !== this.identity) throw new StoreError("REPLACED");
    if (regular(this.jail, "maintenance.lock")) throw new StoreError("MAINTENANCE");
  }
  load() {
    this.jail.ensureRoot();
    this.checkLayout();
    this.jail.mkdir("tmp");
    for (const name of readdirSync(this.tmpDir)) if (name.startsWith("git-") || name.startsWith("agy-")) this.jail.remove(join("tmp", name));
    this.db = openDatabase(this.jail);
    this.identity = regular(this.jail, DB_NAME).ino;
    try {
      const policyKey = evidencePolicyKey(this.db, this.#secrets);
      const lease = this.write(() => {
        assertSafeEvidence(this.db, (value) => this.safe(value), policyKey);
        this.db.prepare("INSERT OR REPLACE INTO import_progress(name,complete,backup) VALUES(?,1,?)").run(EVIDENCE_POLICY, policyKey);
        // Publish the lease atomically with its validated policy. Another startup
        // cannot audit a different credential set in a lease-free gap.
        return publishLease(this.db);
      });
      this.leaseId = lease.id;
      if (lease.removed) console.error(`MCR: removed ${lease.removed} stale writer leases`);
      importLegacy(this);
      this.tasks.importLegacy();
      this.write(() => this.db.prepare("INSERT OR REPLACE INTO retention_settings VALUES(1,?,?,?,?)").run(...Object.values(this.limits)));
      this.refresh();
      // Best effort after imports: active readers may retain WAL frames; this is not a hard disk cap.
      this.db.prepare("PRAGMA wal_checkpoint(TRUNCATE)").get();
      this.baseline = this.seen.size === 0 && this.highestRevision === 0;
      return this.current;
    } catch (error) {
      try { this.close(); } catch { this.db.close(); }
      throw error;
    }
  }
  close() {
    if (!this.db?.isOpen) { this.tasks.close(); return; }
    if (regular(this.jail, DB_NAME)?.ino === this.identity && !regular(this.jail, "maintenance.lock")) transaction(this.db, () => this.db.prepare("DELETE FROM writer_leases WHERE id=?").run(this.leaseId));
    this.db.close();
    this.tasks.close();
  }
  write(action) { this.checkLayout(); return transaction(this.db, action); }
  #refreshState() {
    const state = this.db.prepare("SELECT * FROM store_state WHERE id=1").get();
    this.highestRevision = state.highest_revision;
    this.eventsRotatedTotal = state.events_rotated_total;
    return state;
  }
  #refreshEventsRotated() {
    this.eventsRotatedTotal = this.db.prepare("SELECT events_rotated_total FROM store_state WHERE id=1").get().events_rotated_total;
  }
  #refreshCurrent(revision) {
    this.current = this.safe(JSON.parse(this.db.prepare("SELECT payload FROM snapshots WHERE revision=?").get(revision)?.payload ?? "null"));
  }
  #refreshEvents() {
    this.events = this.db.prepare("SELECT payload FROM events ORDER BY seq").all().map((row) => this.safe(JSON.parse(row.payload)));
  }
  #refreshSeen() {
    this.seen = new Set(this.db.prepare("SELECT id FROM seen ORDER BY seq").all().map((row) => row.id));
  }
  #refreshSources() {
    this.restoredSources = Object.fromEntries(this.db.prepare("SELECT id,payload FROM source_states").all().map((row) => [row.id, this.safe(JSON.parse(row.payload))]));
  }
  #refreshHistory() {
    this.history = this.db.prepare("SELECT revision,published_at,summary FROM history ORDER BY revision").all().map((row) => ({ ...row, summary: this.safe(JSON.parse(row.summary)) }));
  }
  refresh() {
    const state = this.#refreshState();
    this.#refreshCurrent(state.current_revision);
    this.#refreshEvents();
    this.#refreshSeen();
    this.#refreshSources();
    this.#refreshHistory();
  }
  insertSnapshot(raw, storedAt = Date.now(), importing = false, sanitized = false) {
    const snapshot = sanitized ? raw : this.safeSource(raw);
    const payload = JSON.stringify(snapshot);
    const sql = importing ? "INSERT OR IGNORE INTO snapshots VALUES(?,?,?,?,?)" : "INSERT INTO snapshots VALUES(?,?,?,?,?)";
    const result = this.db.prepare(sql).run(snapshot.revision, snapshot.content_hash, snapshot.published_at, storedAt, payload);
    if (result.changes) for (const source of snapshot.sources ?? []) this.db.prepare("INSERT INTO snapshot_sources VALUES(?,?,?,?)").run(snapshot.revision, source.id, source.status ?? null, source.error ?? null);
    return payload;
  }
  publish({ content, contentHash, publishedAt }) {
    if (this.current !== null && this.current.content_hash === contentHash) {
      this.checkLayout();
      return false;
    }
    let changed = false, stored = null, revision = this.highestRevision, historyChanged = false;
    this.write(() => {
      const state = this.db.prepare("SELECT * FROM store_state WHERE id=1").get();
      if (this.db.prepare("SELECT content_hash FROM snapshots WHERE revision=?").get(state.current_revision)?.content_hash === contentHash) return;
      const snapshot = this.safeSource({ ...content, revision: state.highest_revision + 1, content_hash: contentHash, published_at: publishedAt });
      const payload = this.insertSnapshot(snapshot, Date.now(), false, true);
      this.db.prepare("UPDATE store_state SET highest_revision=?,current_revision=? WHERE id=1").run(snapshot.revision, snapshot.revision);
      if (snapshot.summary) {
        const expired = this.db.prepare("DELETE FROM history WHERE julianday(published_at) < julianday(?) - ?").run(publishedAt, this.limits.maxAgeMs / DAY_MS).changes;
        const last = this.db.prepare("SELECT * FROM history ORDER BY revision DESC LIMIT 2").all();
        const coalesced = last.length > 1 && Date.parse(publishedAt) - Date.parse(last[1].published_at) < HISTORY_STEP_MS
          ? this.db.prepare("DELETE FROM history WHERE revision=?").run(last[0].revision).changes : 0;
        const inserted = this.insertHistory({ revision: snapshot.revision, published_at: snapshot.published_at, summary: snapshot.summary }, true);
        const trimmed = this.db.prepare("DELETE FROM history WHERE revision NOT IN (SELECT revision FROM history ORDER BY revision DESC LIMIT ?)").run(MAX_HISTORY).changes;
        historyChanged = Boolean(expired || coalesced || inserted || trimmed);
      }
      this.pruned.snapshots += this.pruneRows(Date.parse(publishedAt));
      stored = payload;
      revision = snapshot.revision;
      changed = true;
    });
    if (!changed) return false;
    this.current = JSON.parse(stored);
    this.highestRevision = revision;
    if (historyChanged) this.#refreshHistory();
    return true;
  }
  insertEvent(raw, sanitized = false) {
    const e = sanitized ? raw : this.safeSource(raw);
    if (typeof raw.id !== "string" || !raw.id || e.id !== raw.id) throw new StoreError("IDENTITY");
    const source = e.source ?? e.id.split(":")[e.id.startsWith("source:") ? 1 : 0];
    this.db.prepare("INSERT OR IGNORE INTO events(id,source,kind,at,issue,title,payload) VALUES(?,?,?,?,?,?,?)").run(e.id, source, e.kind ?? null, e.at ?? null, e.issue ?? null, e.title ?? null, JSON.stringify(e));
  }
  addEvents(events) {
    const fresh = [], baseline = this.baseline;
    for (const raw of events) {
      if (typeof raw.id !== "string" || !raw.id) throw new StoreError("IDENTITY");
    }
    const candidates = [];
    for (const raw of events) {
      if (this.seen.has(raw.id)) continue;
      const e = this.safeSource(raw);
      if (e.id !== raw.id) throw new StoreError("IDENTITY");
      candidates.push(e);
    }
    if (candidates.length === 0) {
      this.checkLayout();
      this.baseline = false;
      return fresh;
    }
    for (let offset = 0; offset < candidates.length; offset += BATCH_SIZE) this.write(() => {
      for (const e of candidates.slice(offset, offset + BATCH_SIZE)) {
        if (!this.insertSeen(e.id).changes) continue;
        if (!baseline) { this.insertEvent(e, true); fresh.push(e); }
      }
      this.db.prepare("DELETE FROM seen WHERE seq NOT IN (SELECT seq FROM seen ORDER BY seq DESC LIMIT ?)").run(this.limits.maxSeen);
      const removed = this.db.prepare("DELETE FROM events WHERE seq NOT IN (SELECT seq FROM events ORDER BY seq DESC LIMIT ?)").run(this.limits.maxEvents).changes;
      this.db.prepare("UPDATE store_state SET events_rotated_total=events_rotated_total+? WHERE id=1").run(removed);
      this.pruned.events += removed;
    });
    this.checkLayout();
    this.baseline = false;
    this.#refreshEvents();
    this.#refreshSeen();
    this.#refreshEventsRotated();
    return fresh;
  }
  insertSource(id, raw, importing = false, sanitized = false) {
    if (this.safe(id) !== id) throw new StoreError("IDENTITY");
    const s = sanitized ? (raw && typeof raw === "object" && !Array.isArray(raw) ? { ...raw } : raw) : this.safeSource(raw);
    if (importing && this.db.prepare("SELECT 1 FROM source_states WHERE id=?").get(id)) return null;
    if (s.data === null) s.data = JSON.parse(this.db.prepare("SELECT payload FROM source_states WHERE id=?").get(id)?.payload ?? "null")?.data ?? null;
    const payload = JSON.stringify(s);
    this.db.prepare("INSERT OR REPLACE INTO source_states VALUES(?,?,?,?,?)").run(id, s.last_success_at ?? null, s.observed_at ?? null, Number(Boolean(s.partial)), payload);
    return payload;
  }
  insertHistory(raw, sanitized = false) {
    const h = sanitized ? raw : this.safeSource(raw);
    const result = this.db.prepare("INSERT OR IGNORE INTO history VALUES(?,?,?)").run(h.revision, h.published_at, JSON.stringify(h.summary));
    if (!result.changes) return 0;
    const insert = this.db.prepare("INSERT INTO history_values VALUES(?,?,?,?)");
    for (const metric of ["prompts", "log_events", "merges", "reviews"]) insert.run(h.revision, metric, "", h.summary[metric] ?? null);
    for (const [agent, value] of Object.entries(h.summary.tokens ?? {})) insert.run(h.revision, "tokens", agent, value);
    return result.changes;
  }
  insertSeen(id) {
    if (typeof id !== "string" || !id || this.safe(id) !== id) throw new StoreError("IDENTITY");
    return this.db.prepare("INSERT OR IGNORE INTO seen(id) VALUES(?)").run(id);
  }
  sourceRows(id, saved, sanitized = false) {
    if (this.safe(id) !== id) throw new StoreError("IDENTITY");
    const safe = sanitized ? saved : this.safeSource(saved);
    return Object.entries(safe.data ?? {}).flatMap(([kind, rows]) => !Array.isArray(rows) ? [] : rows.flatMap((raw) => {
      if (this.safe(kind) !== kind) throw new StoreError("IDENTITY");
      const row = sanitized ? raw : this.safeSource(raw), key = row?.id ?? row?.number ?? row?.tag ?? row?.name;
      if (key != null && !["string", "number"].includes(typeof key)) throw new StoreError("IDENTITY");
      if (typeof key === "number" && !Number.isSafeInteger(key)) throw new StoreError("IDENTITY");
      return key == null ? [] : [[id, kind, String(key), typeof row.state === "string" ? row.state : null, row.updated_at ?? row.time ?? row.at ?? null, JSON.stringify(row)]];
    }));
  }
  insertRecord(row) {
    this.db.prepare(
      "INSERT INTO source_records(source,kind,id,status,updated_at,payload) VALUES(?,?,?,?,?,?) "
      + "ON CONFLICT(source,kind,id) DO UPDATE SET status=excluded.status,updated_at=excluded.updated_at,payload=excluded.payload "
      + "WHERE source_records.status IS NOT excluded.status OR source_records.updated_at IS NOT excluded.updated_at OR source_records.payload IS NOT excluded.payload",
    ).run(...row);
  }
  saveSources(states) {
    // Upsert only: a missing or failed source never removes its last successful evidence.
    this.restoredSources ??= {};
    for (const [id, saved] of Object.entries(states)) {
      if (!saved) continue;
      if (this.safe(id) !== id) throw new StoreError("IDENTITY");
      const safe = this.safeSource(saved);
      const rows = this.sourceRows(id, safe, true);
      const payload = this.write(() => this.insertSource(id, safe, false, true));
      this.restoredSources[id] = JSON.parse(payload);
      // Queryable evidence fields accompany the full cache payload. Incomplete sweeps retain known IDs.
      for (let offset = 0; offset < rows.length; offset += BATCH_SIZE) this.write(() => { for (const row of rows.slice(offset, offset + BATCH_SIZE)) this.insertRecord(row); });
    }
    this.checkLayout();
  }
  retention() {
    const oldest = this.db.prepare("SELECT min(revision) AS n FROM snapshots").get().n;
    return { oldest_revision: oldest, revisions_removed: oldest !== null && oldest > 1 ? oldest - 1 : 0, events_rotated_total: this.db.prepare("SELECT events_rotated_total AS n FROM store_state WHERE id=1").get().n };
  }
  eventsAfter(afterId, limit) {
    return this.db.prepare("SELECT payload FROM events WHERE seq > coalesce((SELECT seq FROM events WHERE id=?),0) ORDER BY seq LIMIT ?").all(afterId ?? null, limit).map((row) => this.safe(JSON.parse(row.payload)));
  }
  pruneRows(now) {
    return this.db.prepare("DELETE FROM snapshots WHERE revision != (SELECT current_revision FROM store_state WHERE id=1) AND (stored_at < ? OR revision NOT IN (SELECT revision FROM snapshots ORDER BY revision DESC LIMIT ?))").run(now - this.limits.maxAgeMs, this.limits.maxRevisions).changes;
  }
  prune(now) { this.pruned.snapshots += this.write(() => this.pruneRows(now.getTime())); this.refresh(); }
}
