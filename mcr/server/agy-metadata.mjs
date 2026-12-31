// Read only bounded metadata from the private conversation copy.
export function agyTimeReader(db, { decode, timestamp, maxBlobBytes }) {
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
  const steps = hasTable.get("steps")
    ? db.prepare(`SELECT metadata FROM steps WHERE typeof(idx)='integer' AND idx BETWEEN 0 AND ?
        AND typeof(metadata)='blob' AND length(metadata)<=? ORDER BY idx DESC`)
    : null;
  return index => {
    if (steps && index !== null) {
      for (const { metadata } of steps.iterate(index, maxBlobBytes)) {
        const iso = timestamp(decode(metadata)?.get(1)?.at(-1)?.value);
        if (iso) return iso;
      }
    }
    // A trajectory start time cannot identify an individual generation.
    return null;
  };
}

export function* agyRecords(db, { parse, indexRefFor, decode, timestamp, maxBlobBytes, rowBatchSize }) {
  const timeFor = agyTimeReader(db, { decode, timestamp, maxBlobBytes });
  // One row of lookahead detects duplicate indices across batch boundaries.
  let pending;
  const query = db.prepare(`SELECT idx,
    CASE WHEN typeof(data)='blob' AND length(data)<=? THEN data END AS data
    FROM gen_metadata ORDER BY idx,rowid LIMIT ? OFFSET ?`);
  for (let offset = 0;; offset += rowBatchSize) {
    let count = 0;
    for (const { idx, data } of query.iterate(maxBlobBytes, rowBatchSize, offset)) {
      count++;
      const duplicate = pending?.idx === idx;
      if (pending) yield resolve(pending, duplicate);
      const indexRef = indexRefFor(idx);
      const parsed = parse(data, timeFor);
      const identity = parsed.requestRef ?? parsed.trajectoryRef;
      const generationRef = identity ? `${indexRef}:${identity}` : indexRef;
      pending = parsed.row ? { idx, indexRef, generationRef, duplicate, ...parsed }
        : { idx, indexRef, reason: parsed.reason === "unreadable" ? "unreadable_blob" : parsed.reason };
    }
    if (count < rowBatchSize) break;
  }
  if (pending) yield resolve(pending, false);

  function resolve(record, nextAtIndex) {
    if ((record.duplicate || nextAtIndex) && record.generationRef === record.indexRef) {
      return { idx: record.idx, indexRef: record.indexRef, reason: "ambiguous_identity" };
    }
    return record;
  }
}
