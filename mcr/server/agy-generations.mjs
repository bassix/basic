// SQLite total() avoids integer overflow and is exact for non-negative
// integer sums through MAX_SAFE_INTEGER. Reject larger groups on read.
const limit = Number.MAX_SAFE_INTEGER;
const generationColumns = `file_id,generation_ref,day,model,input,output,cached,updated_at,
  generated_at,session_id,request_ref,step_ref,agy_f6,agy_f9,agy_f10`;
const AGY_SCHEMA = `
  CREATE TABLE IF NOT EXISTS token_source_agy_generations(
    file_id TEXT NOT NULL, generation_ref TEXT NOT NULL, day TEXT NOT NULL, model TEXT NOT NULL,
    input INTEGER, output INTEGER, cached INTEGER, updated_at TEXT NOT NULL,
    generated_at TEXT NOT NULL, session_id TEXT NOT NULL, request_ref TEXT, step_ref TEXT,
    agy_f6 INTEGER, agy_f9 INTEGER, agy_f10 INTEGER,
    ambiguous INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(file_id,generation_ref)
  );
  CREATE INDEX IF NOT EXISTS agy_generations_day_model ON token_source_agy_generations(day,model);

  CREATE VIEW agy_generations AS
    SELECT g.* FROM token_source_agy_generations g WHERE NOT EXISTS (
      SELECT 1 FROM token_source_daily d WHERE d.path=g.file_id AND d.agent='agy'
    );

  CREATE VIEW token_source_usage AS
    SELECT path,day,agent,model,worktree,agent_id,input,output,cache_read,cache_read_reported,
           cache_read_daily,cache_creation,reasoning,counted,messages,agy_f6,agy_f9,agy_f10
    FROM token_source_daily
    UNION ALL
    SELECT file_id,day,'agy',model,'','',input,output,coalesce(cached,0),cached IS NOT NULL,
           coalesce(cached,0),0,0,coalesce(input,0)+coalesce(output,0),1,agy_f6,agy_f9,agy_f10
    FROM agy_generations;

  CREATE VIEW agy_combined AS
    SELECT * FROM token_source_usage WHERE agent='agy';

  CREATE VIEW token_source_activity AS
    SELECT * FROM token_source_sessions
    UNION ALL
    SELECT file_id,session_id,'agy',min(generated_at),max(generated_at),
           round(unixepoch(max(generated_at),'subsec')*1000),substr(max(generated_at || model),25),
           total(input),total(output),total(cached),count(cached),total(coalesce(input,0)+coalesce(output,0)),count(*)
    FROM agy_generations GROUP BY file_id
    HAVING total(coalesce(input,0)+coalesce(output,0))+total(cached)<=${limit};
`;

export function ensureAgySchema(db) {
  db.exec(`
    DROP VIEW IF EXISTS agy_combined;
    DROP VIEW IF EXISTS token_source_usage;
    DROP VIEW IF EXISTS token_source_activity;
    DROP VIEW IF EXISTS agy_generations;
  `);
  db.exec(AGY_SCHEMA);
}

export function invalidTotals(db, fields) {
  return db.prepare(`SELECT count(*) n FROM (
    SELECT day FROM agy_combined GROUP BY day
      HAVING ${fields.map(field => `total(${field})>${limit}`).join(" OR ")}
          OR total(counted)+total(cache_read)>${limit}
          OR total(counted)+total(cache_read_daily)>${limit}
    UNION ALL
    SELECT file_id FROM agy_generations GROUP BY file_id
      HAVING total(coalesce(input,0)+coalesce(output,0))+total(cached)>${limit}
  )`).get().n;
}

export function isLegacy(db, file) {
  return Boolean(db.prepare("SELECT 1 FROM token_source_daily WHERE path=? AND agent='agy' LIMIT 1").get(file));
}

export function generationKeys(db) {
  const keys = new Set();
  for (const { gen_key } of db.prepare("SELECT gen_key FROM token_source_generations").iterate()) keys.add(gen_key);
  for (const row of db.prepare("SELECT generation_ref,request_ref,step_ref FROM agy_generations").iterate()) {
    for (const key of Object.values(row)) if (key) keys.add(key);
  }
  return keys;
}

// Stream the private copy inside one synchronous transaction. A thrown error rolls the entire pass back.
// Missing or invalid records leave previous generations intact.
export function importGenerations(store, file, fingerprint, records, fileHash, sessionId) {
  // Within a file and index, the stable key is the request ID or, without one,
  // trajectory_id + last_step_index. A matching reading takes the larger value
  // of each of the six counters and moves the day with the timestamp.
  // Within an unchanged file identity, file + index identifies an index-only
  // reading. Re-reads take the same per-counter maxima. Adopt a new stable
  // key in place unless another row already has it. In that case update
  // the keyed row alone and leave the index-only row unchanged.
  // Duplicate or reused indices with different stable keys keep both histories.
  // Missing rows and replaced or shorter files never delete stored generations.
  const { db } = store;
  store.write(() => {
    if (isLegacy(db, file)) return;
    const now = new Date().toISOString();
    // Replacement breaks index continuity even for rows absent from this pass.
    const previous = store.file(file);
    if (previous?.ctx.generations) {
      const replaced = previous.ctx.ino !== fingerprint.ctx.ino;
      // Discard obsolete duplicate-index locks when upgrading the same file.
      if (replaced || previous.ctx.stable_keys !== fingerprint.ctx.stable_keys) {
        db.prepare(`UPDATE token_source_agy_generations SET ambiguous=?
          WHERE file_id=? AND request_ref IS NULL AND instr(generation_ref, ':')=0`).run(Number(replaced), file);
      }
    }
    // A pre-label generation may store its request under the bare index.
    const baseAt = db.prepare(`SELECT request_ref,ambiguous FROM token_source_agy_generations
      WHERE file_id=? AND generation_ref=?`);
    const anyAt = db.prepare(`SELECT 1 FROM token_source_agy_generations
      WHERE file_id=? AND generation_ref GLOB ? LIMIT 1`);
    const owner = db.prepare(`SELECT generation_ref FROM token_source_agy_generations
      WHERE file_id=? AND (request_ref=? OR generation_ref GLOB ?)
      ORDER BY generation_ref=? DESC, generation_ref LIMIT 1`);
    const adopt = db.prepare(`UPDATE token_source_agy_generations SET generation_ref=?,request_ref=?
      WHERE file_id=? AND generation_ref=?`);
    const upsert = db.prepare(`INSERT INTO token_source_agy_generations(${generationColumns})
      VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
      ON CONFLICT(file_id,generation_ref) DO UPDATE SET
        day=coalesce(excluded.day,day), model=coalesce(nullif(excluded.model,'unknown'),model),
        updated_at=excluded.updated_at, generated_at=coalesce(excluded.generated_at,generated_at),
        request_ref=coalesce(excluded.request_ref,request_ref), step_ref=coalesce(excluded.step_ref,step_ref),
        ${["input", "output", "cached", "agy_f6", "agy_f9", "agy_f10"].map(field =>
          `${field}=CASE WHEN ${field} IS NULL OR excluded.${field} > ${field} THEN excluded.${field} ELSE ${field} END`).join(", ")}
      WHERE request_ref IS excluded.request_ref`);
    const errors = new Map();
    const countError = reason => errors.set(reason, (errors.get(reason) ?? 0) + 1);
    let offset = -1;
    for (const record of records()) {
      offset = record.idx;
      if (record.reason) {
        countError(record.reason);
        continue;
      }
      const { indexRef, iso, requestRef, stepRef, row } = record;
      const stable = requestRef ?? record.trajectoryRef;
      const base = baseAt.get(file, indexRef);
      const indexOnly = base && !base.request_ref && !base.ambiguous;
      let generationRef = record.generationRef;
      if (!stable) {
        if (!indexOnly && anyAt.get(file, indexRef + "*")) {
          countError("ambiguous_identity");
          continue;
        }
      } else if (indexOnly) {
        const keyed = owner.get(file, requestRef, "*:" + stable, generationRef);
        if (keyed) generationRef = keyed.generation_ref;
        else adopt.run(generationRef, requestRef, file, indexRef);
      } else if (requestRef && base?.request_ref === requestRef) {
        generationRef = indexRef;
      }
      const { changes } = upsert.run(file, generationRef, row.day, row.model, row.input, row.output, row.cache_read_reported ? row.cache_read : null,
        now, iso, sessionId, requestRef, stepRef, row.agy_f6, row.agy_f9, row.agy_f10);
      if (changes === 0) countError("ambiguous_identity");
    }

    db.prepare("DELETE FROM token_source_diagnostics WHERE path=?").run(file);
    const insert = db.prepare("INSERT INTO token_source_diagnostics(path,source,file_hash,reason,count) VALUES(?,'agy',?,?,?)");
    for (const [reason, count] of errors) insert.run(file, fileHash, reason, count);
    const ctx = { ...fingerprint.ctx, generations: true, unreadable: errors.get("unreadable_blob") ?? 0 };
    db.prepare(`INSERT INTO token_source_files(path,size,mtime_ms,offset,ctx) VALUES(?,?,?,?,?)
      ON CONFLICT(path) DO UPDATE SET size=excluded.size,mtime_ms=excluded.mtime_ms,offset=excluded.offset,ctx=excluded.ctx`)
      .run(file, fingerprint.size, fingerprint.mtime_ms, offset, JSON.stringify(store.sanitize(ctx)));
  });
  store.cache = null;
  store.version++;
}
