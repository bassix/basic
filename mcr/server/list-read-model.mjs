// Disposable SQLite projection for current lists; never alters the persistent schema or evidence.
import { setImmediate as yieldTurn } from "node:timers/promises";
import { listRecords, listQuality, storedListPayload, restoredListPayload } from "./list-records.mjs";
import { parseListQuery, queryList } from "./list-query.mjs";

const KINDS = ["issues", "pulls", "signals", "sprints", "releases", "milestones", "runs", "usage", "retros", "lessons", "decisions", "effort"];
const CHUNK = 100;
const EMPTY_COUNTS = () => Object.fromEntries(KINDS.map((kind) => [kind, 0]));

export class ListReadModel {
  constructor(store) {
    this.store = store;
    this.db = store.db;
    this.current = null;
    this.pending = null;
    this.running = null;
    this.closed = false;
    this.failure = null;
    this.epoch = 0;
    this.buildingRevision = null;
    store.checkLayout();
    this.db.exec(`PRAGMA temp_store=MEMORY;
      CREATE TEMP TABLE mcr_read_records (
        epoch INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, number INTEGER,
        status TEXT, title TEXT, at_ms INTEGER, at TEXT, category TEXT, actor TEXT, source TEXT,
        payload TEXT NOT NULL, PRIMARY KEY(epoch,kind,id)
      );
      CREATE INDEX temp.mcr_read_time ON mcr_read_records(epoch,kind,at_ms DESC,id);
      CREATE INDEX temp.mcr_read_number ON mcr_read_records(epoch,kind,number,id);
      CREATE INDEX temp.mcr_read_title ON mcr_read_records(epoch,kind,title,id)`);
    this.insert = this.db.prepare("INSERT OR IGNORE INTO temp.mcr_read_records VALUES(?,?,?,?,?,?,?,?,?,?,?,?)");
  }

  offer(snapshot) {
    if (this.closed || !snapshot || this.current?.revision >= snapshot.revision || this.buildingRevision >= snapshot.revision || this.pending?.revision >= snapshot.revision) return this.running ?? Promise.resolve();
    this.pending = snapshot;
    if (!this.running) this.running = this.drain().catch(() => {
      this.failure = "Current list projection could not be built";
    }).finally(() => { this.running = null; });
    return this.running;
  }

  async drain() {
    while (!this.closed && this.pending) {
      const snapshot = this.pending;
      this.pending = null;
      this.buildingRevision = snapshot.revision;
      const epoch = ++this.epoch, omitted = EMPTY_COUNTS(), duplicates = EMPTY_COUNTS();
      try {
        const iterator = listRecords(snapshot);
        let done = false;
        while (!done && !this.closed) {
          await yieldTurn();
          if (this.closed) return;
          this.store.checkLayout();
          this.db.exec("BEGIN");
          try {
            for (let count = 0; count < CHUNK; count += 1) {
              const next = iterator.next();
              if (next.done) { done = true; break; }
              const { kind, row } = next.value;
              if (!row) { omitted[kind] += 1; continue; }
              const result = this.insert.run(epoch, row.kind, row.id, row.number, row.status, row.title, row.at_ms, row.at, row.category, row.actor, row.source, storedListPayload(row));
              if (!result.changes) duplicates[kind] += 1;
            }
            this.db.exec("COMMIT");
          } catch (error) { this.db.exec("ROLLBACK"); throw error; }
        }
        if (this.closed) return;
        const quality = Object.fromEntries(KINDS.map((kind) => [kind, listQuality(snapshot, kind, omitted[kind], duplicates[kind])]));
        // Readers switch only after a whole generation is ready, never to a partially built list.
        this.current = { epoch, revision: snapshot.revision, publishedAt: snapshot.published_at, quality };
        this.failure = null;
      } catch {
        this.failure = "Current list projection could not be built";
      }
      this.buildingRevision = null;
      if (!this.closed) await this.prune();
    }
  }

  async prune() {
    let removed;
    do {
      await yieldTurn();
      if (this.closed) return;
      this.store.checkLayout();
      removed = this.db.prepare("DELETE FROM temp.mcr_read_records WHERE rowid IN (SELECT rowid FROM temp.mcr_read_records WHERE epoch != ? LIMIT ?)").run(this.current?.epoch ?? -1, CHUNK).changes;
    } while (removed);
  }

  query(kind, params) {
    const query = parseListQuery(kind, params);
    this.store.checkLayout();
    const current = this.current;
    const result = queryList(this.db, current?.epoch ?? -1, kind, query, (row) => restoredListPayload(kind, row));
    const latestRevision = this.store.current?.revision ?? current?.revision ?? null;
    return { ...result, available: current !== null, revision: current?.revision ?? null,
      latest_revision: latestRevision, outdated: current !== null && latestRevision !== current.revision,
      published_at: current?.publishedAt ?? null, building: this.running !== null,
      cause: this.failure ?? (!current ? "Current list projection is building or has no source snapshot" : null),
      quality: current?.quality[kind] ?? listQuality(null, kind) };
  }

  close() {
    this.closed = true;
    this.pending = null;
    this.current = null;
    // A suspended builder checks closed before its next DB operation; the owner may close the store now.
    if (this.db.isOpen) this.db.exec("DROP TABLE IF EXISTS temp.mcr_read_records");
  }
}
