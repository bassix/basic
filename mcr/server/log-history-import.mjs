// Explicit archive bootstrap, not an unbounded live collector. Only bounded headers enter the parser.
import { createHash } from "node:crypto";
import { lstat } from "node:fs/promises";
import { basename, join } from "node:path";
import { setImmediate } from "node:timers/promises";
import { readHead, realInside } from "./adapters/files.mjs";
import { findLog, listLogs } from "./log-directory.mjs";
import { readHistoryMetadata } from "./log-history-metadata.mjs";

const hash = (value) => createHash("sha256").update(value).digest("hex");
export const HISTORY_BATCH_SIZE = 100;
const IO_BATCH_SIZE = 16;
export const HISTORY_HEAD_BYTES = 8192;

// Same physical fingerprint plus a now-missing former name is rename evidence.
// Matching metadata alone is insufficient: copies and rotated originals stay independent.
async function observedRename(base, name, fingerprint, parsed, history) {
  if (parsed.kind !== "event") return null;
  const previous = history.fileRecord(name);
  const probes = [[parsed.event.id, fingerprint], ...(previous?.event_id && previous.reason === null ? [[previous.event_id, previous.fingerprint]] : [])];
  const absent = new Map();
  for (const [id, value] of probes) for (const alias of history.renameCandidates(name, id, value)) {
    if (!history.safeName(alias.name)) continue;
    try { if (!(await findLog(base, alias.name))) absent.set(alias.name, alias); }
    catch { /* an unreadable former name is no rename evidence */ }
  }
  return absent.size === 1 ? [...absent.values()][0] : null;
}

// `listed` is the path from the listing; without one, or after a move, the name is looked up.
async function locate(base, name, listed) {
  if (listed) {
    try { return [join(base, listed), await lstat(join(base, listed))]; }
    catch (error) { if (error.code !== "ENOENT") throw error; }
  }
  const path = (await findLog(base, name)) ?? join(base, name);
  return [path, await lstat(path)];
}

async function readRecord(base, name, history, listed = null) {
  if (!history.safeName(name)) return { name, fingerprint: hash(name), parsed: { kind: "skip", reason: "unsafe_name", legacy: false } };
  try {
    const [path, info] = await locate(base, name, listed);
    const fingerprint = hash(`${info.size}:${info.mtimeMs}:${info.ino}`);
    if (history.known(name, fingerprint)) return null;
    // Its own fingerprint: a second name that goes away (an interrupted move) leaves size, time and inode as they are.
    if (!info.isFile() || info.isSymbolicLink() || info.nlink !== 1) return { name, fingerprint: hash(`not_regular:${fingerprint}`), parsed: { kind: "skip", reason: "not_regular", legacy: false } };
    const text = await readHead(path, HISTORY_HEAD_BYTES, info.size);
    const parsed = readHistoryMetadata(text, info.size <= HISTORY_HEAD_BYTES, `ai-log/${name}`);
    return { name, fingerprint, parsed, renamedFrom: await observedRename(base, name, fingerprint, parsed, history) };
  } catch {
    return { name, fingerprint: hash("unreadable"), parsed: { kind: "skip", reason: "unreadable", legacy: false } };
  }
}

export async function backfillLogHistory({ root, history, signal, rescan = false, onChunk = null }) {
  if (history.state().complete && !rescan) return history.report();
  const base = realInside(root, "ai-log");
  if (!base) throw Object.assign(new Error("Historical log source unavailable"), { code: "LOG_SOURCE_UNAVAILABLE" });
  // One fixed manifest makes the checkpoint reproducible. A changed manifest safely restarts an idempotent sweep.
  const { entries } = await listLogs(base);
  const names = entries.map((entry) => entry.name);
  const manifest = hash(JSON.stringify(names));
  let state = history.begin(manifest, names.length);
  if (rescan && state.complete) {
    history.write(() => history.db.prepare("UPDATE log_history_state SET cursor=0 WHERE id=1").run());
    state = history.state();
  }
  for (let start = state.cursor; start < names.length; start += HISTORY_BATCH_SIZE) {
    if (signal?.aborted) return { ...history.report(), interrupted: true };
    const end = Math.min(start + HISTORY_BATCH_SIZE, names.length);
    const records = [];
    for (let at = start; at < end; at += IO_BATCH_SIZE) {
      records.push(...(await Promise.all(entries.slice(at, Math.min(end, at + IO_BATCH_SIZE)).map(({ name, path }) => readRecord(base, name, history, path)))).filter(Boolean));
    }
    // Data, rollups and the cursor commit together. A crash can only replay a complete idempotent chunk.
    history.applyBatch(records, { cursor: end });
    // A full quality report scans the archive; production reconciliation has no observer.
    if (onChunk !== null) await onChunk(history.report());
    await setImmediate();
  }
  history.finish();
  return history.report();
}

export async function ingestLiveLogMetadata(history, events, { root = null, signal } = {}) {
  const base = root ? realInside(root, "ai-log") : null;
  for (let at = 0; at < events.length; at += HISTORY_BATCH_SIZE) {
    if (signal?.aborted) return;
    const candidates = events.slice(at, at + HISTORY_BATCH_SIZE).map((event) => ({
      name: typeof event.file === "string" ? basename(event.file) : "invalid",
      fingerprint: hash(`metadata:${event.id}`),
      parsed: event.time_known && event.time ? { kind: "event", event, legacy: false, supersedes: event.supersedes ?? null } : { kind: "skip", reason: "invalid_time", legacy: false },
    })).filter((record) => !history.knownEvent(record.name, record.parsed.event?.id) && !history.known(record.name, record.fingerprint));
    const records = base ? [] : candidates;
    if (base) for (let start = 0; start < candidates.length; start += IO_BATCH_SIZE) {
      records.push(...(await Promise.all(candidates.slice(start, start + IO_BATCH_SIZE).map((record) => readRecord(base, record.name, history)))).filter(Boolean));
    }
    if (records.length) history.applyBatch(records);
    await setImmediate();
  }
}
