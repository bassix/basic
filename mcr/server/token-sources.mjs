// Token usage read at its source (#948, #2298): Codex session files, Claude Code subagent transcripts of this project,
// and agy (Gemini) conversation SQLite databases. Only usage numbers, model, timestamp, session id and working
// directory are read. Prompt and answer text is never parsed into a result, stored or logged; a line is looked at
// only after a cheap marker check.
import { createHash } from "node:crypto";
import { closeSync, constants, openSync, readSync } from "node:fs";
import { lstat, mkdir, mkdtemp, open, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative, sep } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { realInside, readHead } from "./adapters/files.mjs";
import { ensureAgySchema, generationKeys, importGenerations, invalidTotals, isLegacy } from "./agy-generations.mjs";
import { agyRecords, agyTimeReader } from "./agy-metadata.mjs";
import { transaction } from "./database.mjs";
import { listLogs } from "./log-directory.mjs";
import { dayOf } from "./metrics/series.mjs";
import { agentOf } from "./metrics/usage.mjs";
import { storageSafe } from "./storage-secrets.mjs";

const CHUNK_BYTES = 4 * 1024 * 1024;
const MAX_LINE_BYTES = 16 * 1024 * 1024;
const MAX_FILES = 20000;
const SEEN_IDS = 64;
const SCAN_INTERVAL_MS = 300000;
export const MAX_AGY_COPY_BYTES = 64 * 1024 * 1024;
export const MAX_AGY_BLOB_BYTES = 2 * 1024 * 1024;
export const AGY_ROW_BATCH_SIZE = 500;
const FIELDS = ["input", "output", "cache_read", "cache_creation", "reasoning"];
const NON_CACHED_FIELDS = ["input", "output", "cache_creation", "reasoning"];
const MAX_SAFE = Number.MAX_SAFE_INTEGER;
const MAX_SAFE_BIG = BigInt(MAX_SAFE);
const DAILY_SUM_FIELDS = [
  "input",
  "output",
  "cache_read",
  "cache_read_reported",
  "cache_read_daily",
  "cache_creation",
  "reasoning",
  "counted",
  "messages",
  "agy_f6",
  "agy_f9",
  "agy_f10",
];
const SESSION_SUM_FIELDS = ["input", "output", "cache_read", "cache_read_reported", "counted", "messages"];
const SAFE_TEXT = /^[\w.:\-/]{1,200}$/;

const isSafeCount = (value) => Number.isSafeInteger(value) && value >= 0;
const isSafeOffset = (value) => Number.isSafeInteger(value) && value >= -1;
const SQLITE_INT_TYPE = /^(?:unsigned\s+)?(?:(?:big|medium|small|tiny)\s*)?int(?:eger|2|8)?$/i;
const isSqliteIntType = (type) => typeof type === "string" && SQLITE_INT_TYPE.test(type.trim().replace(/\s+/g, " "));
const count = (value) => (isSafeCount(value) ? value : 0);
const reported = (value) => (isSafeCount(value) ? value : null);
const positiveInt = (value, fallback) => (Number.isSafeInteger(value) && value > 0 ? value : fallback);

function safeAdd(a, b) {
  if (!isSafeCount(a) || !isSafeCount(b) || a > MAX_SAFE - b) return null;
  return a + b;
}

function toSafeInt(value) {
  if (typeof value === "bigint") {
    return value >= 0n && value <= MAX_SAFE_BIG ? Number(value) : null;
  }
  return isSafeCount(value) ? value : null;
}

const zeroFields = (fields) => Object.fromEntries(fields.map((field) => [field, 0]));

function safeAddFields(base, delta, fields) {
  const next = {};
  for (const field of fields) {
    const sum = safeAdd(base?.[field] ?? 0, delta?.[field] ?? 0);
    if (sum === null) return null;
    next[field] = sum;
  }
  return next;
}

function validRowCounts(row) {
  if (!row || typeof row !== "object") return false;
  for (const field of DAILY_SUM_FIELDS) {
    if (!isSafeCount(row[field] ?? 0)) return false;
  }
  if (safeAdd(row.counted, row.cache_read_daily ?? row.cache_read ?? 0) === null) return false;
  if (safeAdd(row.counted, row.cache_read ?? 0) === null) return false;
  return true;
}

function validSessionCounts(session) {
  if (!session || typeof session !== "object") return false;
  for (const field of SESSION_SUM_FIELDS) {
    if (!isSafeCount(session[field] ?? 0)) return false;
  }
  if (safeAdd(session.counted, session.cache_read ?? 0) === null) return false;
  return true;
}

function safePolicyText(value, sanitize = storageSafe) {
  if (typeof value !== "string" || !SAFE_TEXT.test(value)) return "";
  try {
    const masked = sanitize(value);
    if (typeof masked !== "string" || masked !== value || masked.includes("[REDACTED]")) return "";
    return masked;
  } catch {
    return "";
  }
}

const safeModel = (value, sanitize = storageSafe) => safePolicyText(value, sanitize) || "unknown";

function safeStorageKey(key, sanitize = storageSafe) {
  try {
    if (typeof key === "string" && sanitize(key) === key && !key.includes("[REDACTED]")) return key;
  } catch {
    // fall through to opaque key
  }
  const colon = typeof key === "string" ? key.indexOf(":") : -1;
  const prefix = colon > 0 ? key.slice(0, colon) : "source";
  return `${prefix}:opaque-${createHash("sha256").update(String(key ?? "")).digest("hex").slice(0, 24)}`;
}

// workTree is "" for the main checkout, the worktree name below .cache/worktrees, or null when the directory belongs to
// another project. The name is kept for a later per-issue mapping.
export function workTree(cwd, hostRoot, sanitize = storageSafe) {
  if (typeof cwd !== "string" || typeof hostRoot !== "string" || hostRoot === "") return null;
  const root = hostRoot.replace(/\/+$/, "");
  if (cwd !== root && !cwd.startsWith(`${root}/`)) return null;
  const match = /^\/\.cache\/worktrees\/([^/]+)/.exec(cwd.slice(root.length));
  return match ? safePolicyText(match[1], sanitize) : "";
}

// issueOfWorkTree: the issue a worktree belongs to (`948`, `948b` or `948-mcr`: the leading number), or null.
export function issueOfWorkTree(tree) {
  const match = /^(\d{1,9})(?:\D|$)/.exec(typeof tree === "string" ? tree : "");
  return match ? Number(match[1]) : null;
}

// Counted tokens follow the one rule of usage.mjs: uncached input + output + cache creation. OpenAI reports `input`
// including the cached part, Anthropic without it.
function counted(row, cachedInInput) {
  const uncached = Math.max(0, row.input - (cachedInInput ? row.cache_read : 0));
  const io = safeAdd(uncached, row.output);
  return io === null ? null : safeAdd(io, row.cache_creation);
}

function addRow(
  rows,
  key,
  usage,
  cachedInInput,
  cacheReported = false,
  cacheReadDaily = usage.cache_read,
  message = true,
) {
  const deltaCounted = counted(usage, cachedInInput);
  if (deltaCounted === null) return false;
  const row = rows.get(key.join("|")) ?? {
    day: key[0],
    agent: key[1],
    model: key[2],
    worktree: key[3],
    agent_id: key[4],
    input: 0,
    output: 0,
    cache_read: 0,
    cache_read_reported: 0,
    cache_read_daily: 0,
    cache_creation: 0,
    reasoning: 0,
    counted: 0,
    messages: 0,
  };
  const delta = {
    input: usage.input,
    output: usage.output,
    cache_read: usage.cache_read,
    cache_read_reported: cacheReported ? 1 : 0,
    cache_read_daily: cacheReadDaily,
    cache_creation: usage.cache_creation,
    reasoning: usage.reasoning,
    counted: deltaCounted,
    messages: message ? 1 : 0,
    agy_f6: 0,
    agy_f9: 0,
    agy_f10: 0,
  };
  const next = safeAddFields(row, delta, DAILY_SUM_FIELDS);
  if (!next || !validRowCounts(next)) return false;
  for (const field of FIELDS) row[field] = next[field];
  row.cache_read_reported = next.cache_read_reported;
  row.cache_read_daily = next.cache_read_daily;
  row.counted = next.counted;
  row.messages = next.messages;
  rows.set(key.join("|"), row);
  return true;
}

function* completeLines(text) {
  let start = 0;
  for (;;) {
    const end = text.indexOf("\n", start);
    if (end < 0) return;
    yield text.slice(start, end);
    start = end + 1;
  }
}

const parse = (line) => {
  try { const value = JSON.parse(line); return value && typeof value === "object" ? value : null; } catch { return null; }
};

// codexCachedDelta computes the reported cached-input delta and next baseline independently of the
// main-line fresh-token delta. An omitted cumulative counter adds nothing and is never reported
// (preserving the baseline unless a non-cached total fell, which restarts the baseline at 0). A
// reported cumulative counter is always marked reported: if a non-cached total fell or the cached
// total fell below the baseline, it uses last_token_usage (or 0) and starts a new baseline.
function codexCachedDelta(totalUsage, lastUsage, beforeCached, nonCachedReset) {
  const reportedTotal = reported(totalUsage.cached_input_tokens);
  if (reportedTotal === null) {
    return {
      delta: 0,
      reported: false,
      baseline: nonCachedReset ? 0 : beforeCached,
    };
  }
  if (nonCachedReset || reportedTotal < beforeCached) {
    return {
      delta: reported(lastUsage?.cached_input_tokens) ?? 0,
      reported: true,
      baseline: reportedTotal,
    };
  }
  return {
    delta: reportedTotal - beforeCached,
    reported: true,
    baseline: reportedTotal,
  };
}

// parseCodexChunk turns complete rollout lines into daily rows. `total_token_usage` is cumulative per session, so each
// event contributes the difference to the previous one; a repeated event contributes nothing and a falling total (a
// restarted counter) contributes `last_token_usage`. An omitted cumulative `cached_input_tokens` adds nothing to
// `cache_read_daily` and leaves `cached_total` unchanged, while `cache_read` and fresh `counted` keep the existing
// main-line calculation (used by cost and per-issue counts).
// ctx carries state between chunks: {session, tree, model, total, cached_total, foreign}.
export function parseCodexChunk(text, ctx, hostRoot, { sanitize = storageSafe } = {}) {
  const state = { ...ctx };
  // Earlier imports stored the raw cwd; only the worktree name is kept now (data minimisation).
  if (state.cwd !== undefined) { state.tree ??= workTree(state.cwd, hostRoot, sanitize); delete state.cwd; }
  // Ensure a legacy context without `cached_total` records it even when the chunk has no `token_count` record.
  if (state.total && !Object.hasOwn(state, "cached_total")) state.cached_total = count(state.total.cache_read);
  const rows = new Map();
  for (const line of completeLines(text)) {
    if (state.foreign) continue;
    const marker = line.includes('"token_count"') ? "token" : line.includes('"session_meta"') ? "meta" : line.includes('"turn_context"') ? "turn" : null;
    if (!marker) continue;
    const entry = parse(line);
    const payload = entry?.payload;
    if (!payload || typeof payload !== "object") continue;
    if (marker === "meta" && entry.type === "session_meta") {
      // A forked session repeats its parent's meta line; the first one is the session's own.
      if (state.session) continue;
      state.session = safePolicyText(payload.id, sanitize) || "unknown";
      state.tree = workTree(payload.cwd, hostRoot, sanitize);
      if (state.tree === null) state.foreign = true;
    } else if (marker === "turn" && entry.type === "turn_context") {
      state.model = safePolicyText(payload.model, sanitize) || state.model || "unknown";
    } else if (marker === "token" && payload.type === "token_count" && payload.info?.total_token_usage) {
      const day = dayOf(entry.timestamp);
      const tree = state.tree ?? null;
      const t = payload.info.total_token_usage;
      const before = state.total ?? {
        input: 0,
        cache_read: 0,
        cache_creation: 0,
        output: 0,
        reasoning: 0,
      };
      const total = {
        input: count(t.input_tokens),
        cache_read: count(t.cached_input_tokens),
        cache_creation: count(t.cache_write_input_tokens),
        output: count(t.output_tokens),
        reasoning: count(t.reasoning_output_tokens),
      };
      let delta = Object.fromEntries(FIELDS.map((field) => [field, total[field] - before[field]]));
      const nonCachedReset = NON_CACHED_FIELDS.some((field) => delta[field] < 0);
      if (FIELDS.some((field) => delta[field] < 0)) {
        const l = payload.info.last_token_usage ?? {};
        delta = {
          input: count(l.input_tokens),
          cache_read: count(l.cached_input_tokens),
          cache_creation: count(l.cache_write_input_tokens),
          output: count(l.output_tokens),
          reasoning: count(l.reasoning_output_tokens),
        };
      }
      const beforeCached = count(state.cached_total ?? state.total?.cache_read);
      const cached = codexCachedDelta(
        t,
        payload.info.last_token_usage,
        beforeCached,
        nonCachedReset,
      );
      state.total = total;
      state.cached_total = cached.baseline;
      const hasDelta = FIELDS.some((field) => delta[field] !== 0);
      if (!day || tree === null || (!hasDelta && !cached.reported)) continue;
      addRow(
        rows,
        [day, agentOf("codex", state.model), state.model ?? "unknown", tree, ""],
        delta,
        true,
        cached.reported,
        cached.delta,
        hasDelta,
      );
    }
  }
  return { rows: [...rows.values()], ctx: state };
}

// parseClaudeChunk reads assistant messages of one subagent transcript. A message is written once per content block with
// identical usage, so the message id de-duplicates it (the last ids are kept in ctx between chunks).
export function parseClaudeChunk(text, ctx, hostRoot, agentId, { sanitize = storageSafe } = {}) {
  const state = { ...ctx, seen: [...(ctx.seen ?? [])] };
  const rows = new Map();
  const safeAgentId = safePolicyText(agentId, sanitize);
  for (const line of completeLines(text)) {
    if (!line.includes('"assistant"') || !line.includes('"usage"')) continue;
    const entry = parse(line);
    const message = entry?.message;
    if (entry?.type !== "assistant" || !message?.usage || typeof message.usage !== "object") continue;
    const tree = workTree(entry.cwd, hostRoot, sanitize);
    const day = dayOf(entry.timestamp);
    const model = safePolicyText(message.model, sanitize);
    const id = typeof message.id === "string" ? message.id : null;
    if (tree === null || !day || !model || model.startsWith("<")) continue;
    if (id) {
      if (state.seen.includes(id)) continue;
      state.seen.push(id);
      if (state.seen.length > SEEN_IDS) state.seen.shift();
    }
    const u = message.usage;
    const cacheRead = reported(u.cache_read_input_tokens);
    addRow(rows, [day, agentOf("subagent", model), model, tree, safeAgentId], { input: count(u.input_tokens), output: count(u.output_tokens), cache_read: cacheRead ?? 0, cache_creation: count(u.cache_creation_input_tokens), reasoning: 0 }, false, cacheRead !== null);
  }
  return { rows: [...rows.values()], ctx: state };
}

const UTF8_STRICT = new TextDecoder("utf-8", { fatal: true });
const TEXT_TIMESTAMP = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2}(?:\.\d{1,9})?)(Z| UTC|[+-]\d{2}:?\d{2})?$/;
const MIN_TS_SEC = 946684800n; // 2000-01-01T00:00:00Z
const MAX_TS_SEC = 4102444800n; // 2100-01-01T00:00:00Z

function readVarint(bytes, offset) {
  let value = 0n;
  let shift = 0n;
  let pos = offset;
  while (pos < bytes.length && shift < 64n) {
    const byte = bytes[pos++];
    // 10th byte (shift 63) carries at most 1 bit of a 64-bit unsigned varint and must not continue.
    if (shift === 63n && byte > 1) return null;
    value |= BigInt(byte & 0x7f) << shift;
    if ((byte & 0x80) === 0) return { value, next: pos };
    shift += 7n;
  }
  return null;
}

// decodeProtobuf decodes wire-format bytes (wire types 0, 1, 2, 5; varints up to 64 bit) into a Map of
// fieldNumber -> [{ wireType, value }]. Never throws: returns null on truncated or malformed input.
export function decodeProtobuf(input) {
  if (!(input instanceof Uint8Array)) return null;
  const fields = new Map();
  let pos = 0;
  while (pos < input.length) {
    const tag = readVarint(input, pos);
    if (!tag) return null;
    pos = tag.next;
    const wireType = Number(tag.value & 7n);
    const field = Number(tag.value >> 3n);
    if (!Number.isSafeInteger(field) || field < 1 || field > 0x1fffffff) return null;
    let value;
    if (wireType === 0) {
      const v = readVarint(input, pos);
      if (!v) return null;
      value = v.value;
      pos = v.next;
    } else if (wireType === 1) {
      if (pos + 8 > input.length) return null;
      value = input.subarray(pos, pos + 8);
      pos += 8;
    } else if (wireType === 2) {
      const len = readVarint(input, pos);
      if (!len || len.value > BigInt(input.length - len.next)) return null;
      const n = Number(len.value);
      value = input.subarray(len.next, len.next + n);
      pos = len.next + n;
    } else if (wireType === 5) {
      if (pos + 4 > input.length) return null;
      value = input.subarray(pos, pos + 4);
      pos += 4;
    } else {
      return null;
    }
    const list = fields.get(field);
    if (list) list.push({ wireType, value });
    else fields.set(field, [{ wireType, value }]);
  }
  return fields;
}

// decodeAgyTimestamp decodes a length-delimited 1.4.7 timestamp either as ISO-8601/RFC3339 text or as a nested
// protobuf Timestamp {1: seconds, 2: nanos}. Returns an ISO UTC string or null.
export function decodeAgyTimestamp(bytes) {
  if (!(bytes instanceof Uint8Array) || bytes.length === 0) return null;
  try {
    const text = UTF8_STRICT.decode(bytes);
    const match = TEXT_TIMESTAMP.exec(text);
    if (match) {
      const [, date, time, rawZone] = match;
      const normTime = time.replace(/(\.\d{3})\d+/, "$1");
      const zone = !rawZone || rawZone === " UTC"
        ? "Z"
        : /^[+-]\d{4}$/.test(rawZone)
          ? `${rawZone.slice(0, 3)}:${rawZone.slice(3)}`
          : rawZone;
      const ms = Date.parse(`${date}T${normTime}${zone}`);
      if (Number.isFinite(ms) && ms >= Number(MIN_TS_SEC) * 1000 && ms <= Number(MAX_TS_SEC) * 1000) {
        return new Date(ms).toISOString();
      }
      return null;
    }
  } catch {
    // Not UTF-8 text; fall through to nested protobuf Timestamp.
  }
  const msg = decodeProtobuf(bytes);
  if (!msg || msg.size === 0) return null;
  for (const key of msg.keys()) if (key !== 1 && key !== 2) return null;
  const secEntry = msg.get(1)?.at(-1);
  if (!secEntry || secEntry.wireType !== 0) return null;
  const nanoEntry = msg.get(2)?.at(-1);
  if (nanoEntry && nanoEntry.wireType !== 0) return null;
  const seconds = secEntry.value;
  const nanos = nanoEntry ? nanoEntry.value : 0n;
  if (seconds < MIN_TS_SEC || seconds > MAX_TS_SEC || nanos >= 1000000000n) return null;
  const ms = Number(seconds) * 1000 + Math.floor(Number(nanos) / 1e6);
  return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
}

const hashBlob = (data) => createHash("sha256").update(data instanceof Uint8Array ? data : String(data ?? "")).digest("hex");
const hashRowMarker = (data, byteLen) => (data instanceof Uint8Array ? hashBlob(data) : hashBlob(`unbounded:${byteLen}`));
const hashFileKey = (key) => createHash("sha256").update(String(key ?? "")).digest("hex").slice(0, 16);
const opaqueGenKey = (kind, value) => createHash("sha256").update(`${kind}:${value}`).digest("hex").slice(0, 24);
const sessionIdOf = (path) => createHash("sha256").update(`agy-session:${path}`).digest("hex").slice(0, 24);

// agyFileKey hashes the agy database filename (UUID) before persistence so raw conversation filenames never enter
// SQLite tables (token_source_files, token_source_daily, token_source_sessions, diagnostics, generations).
export function agyFileKey(relativePath) {
  return `agy:${createHash("sha256").update(`agy-file:${String(relativePath ?? "")}`).digest("hex").slice(0, 24)}`;
}

// agyRowCoversDay: shared source-precedence coverage predicate for agy (Gemini) (#2298).
// Any imported conversation-source row for agy covers its day — including generations carrying only raw
// counters (1.4.6/1.4.9/1.4.10) with zero billable tokens — so usage and cost always agree.
export function agyRowCoversDay(row) {
  if (!row || typeof row !== "object" || row.agent !== "agy" || typeof row.day !== "string" || row.day === "") return false;
  if (Number.isFinite(row.messages)) return row.messages > 0;
  return [row.input, row.output, row.cache_read, row.cache_creation, row.cached_input, row.counted, row.agy_f6, row.agy_f9, row.agy_f10]
    .some((value) => Number.isFinite(value) && value > 0);
}

// agyCoveredDays: derives the set of days covered by the agy conversation source from either a daily-usage Map
// (log-history-series.mjs) or source rows (cost.mjs), using the same coverage predicate.
export function agyCoveredDays(source) {
  const days = new Set();
  if (!source) return days;
  if (source instanceof Map) {
    for (const [day, agents] of source) {
      if (typeof day !== "string" || day === "" || !agents || typeof agents !== "object") continue;
      const entry = agents.agy;
      if (entry === undefined || entry === null) continue;
      const counted = typeof entry === "object" ? entry.counted : entry;
      const messages = typeof entry === "object" ? entry.messages : undefined;
      const covered = Number.isFinite(messages) ? messages > 0 : Number.isFinite(counted);
      if (covered) days.add(day);
    }
    return days;
  }
  if (Array.isArray(source)) {
    for (const row of source) {
      if (agyRowCoversDay(row)) days.add(row.day);
    }
  }
  return days;
}

// agyGenerationKeys derives opaque SHA-256 deduplication keys from request_id and/or (cascade_id, step).
// Raw identifiers are never returned or persisted.
export function agyGenerationKeys({ request_id = null, cascade_id = null, step = null, last_step_index = null } = {}) {
  const keys = [];
  if (typeof request_id === "string" && request_id.trim() !== "") {
    keys.push(opaqueGenKey("request_id", request_id.trim()));
  }
  const rawStep = step ?? last_step_index;
  const normStep = Number.isSafeInteger(rawStep) && rawStep >= 0
    ? String(rawStep)
    : typeof rawStep === "string" && /^\d+$/.test(rawStep.trim())
      ? rawStep.trim()
      : null;
  if (typeof cascade_id === "string" && cascade_id.trim() !== "" && normStep !== null) {
    keys.push(opaqueGenKey("cascade_step", `${cascade_id.trim()}:${normStep}`));
  }
  return keys;
}

function agyLabels(outer, sanitize) {
  let lastStep = null;
  let model = "unknown";
  let rawRequestId = null;
  let rawCascadeId = null;
  let trajectoryId = null;
  let rawStep = null;
  for (const labelEntry of outer.get(20) ?? []) {
    if (labelEntry.wireType !== 2) return null;
    const kv = decodeProtobuf(labelEntry.value);
    if (!kv) return null;
    const kEntry = kv.get(1)?.at(-1);
    const vEntry = kv.get(2)?.at(-1);
    if (kEntry?.wireType === 2 && vEntry?.wireType === 2) {
      try {
        const k = UTF8_STRICT.decode(kEntry.value);
        const v = UTF8_STRICT.decode(vEntry.value);
        if (k === "last_step_index" && /^\d+$/.test(v.trim()) && isSafeCount(Number(v))) lastStep = Number(v);
        if (k === "model_enum") {
          model = safeModel(v, sanitize);
        } else if (k === "request_id" && v.trim() !== "") {
          if (rawRequestId && rawRequestId !== v.trim()) return null;
          rawRequestId = v.trim();
        } else if (k === "cascade_id" && v.trim() !== "") {
          rawCascadeId = v.trim();
        } else if (k === "trajectory_id" && v.trim() !== "") {
          trajectoryId = v.trim();
        } else if ((k === "last_step_index" || k === "step" || k === "step_index") && /^\d+$/.test(v.trim())) {
          rawStep = v.trim();
        }
      } catch {
        // Ignore non-UTF-8 label entries.
      }
    }
  }

  const name = outer.get(19)?.at(-1);
  if (model.startsWith("MODEL_PLACEHOLDER_") && name?.wireType === 2) {
    try {
      model = safeModel(UTF8_STRICT.decode(name.value), sanitize);
    } catch {
      model = "unknown";
    }
  }
  return { model, rawRequestId, rawCascadeId, rawStep, lastStep, trajectoryId };
}

// parseAgyGeneration extracts usage counters (1.4.1 uncached input, 1.4.2 cached input, 1.4.3 output, raw extra
// counters 1.4.6/1.4.9/1.4.10), timestamp/day (usage or step metadata), model and opaque
// deduplication keys from one gen_metadata.data protobuf blob (#2298). Never throws; malformed/truncated blobs return
// { ok: false, reason: "unreadable" } and blobs missing usage/timestamp return { ok: true, row: null, reason: "missing_usage" }.
export function parseAgyGeneration(blob, { sanitize = storageSafe, maxBlobBytes = MAX_AGY_BLOB_BYTES, timeFor, previous } = {}) {
  if (!(blob instanceof Uint8Array) || blob.byteLength > maxBlobBytes) return { ok: false, reason: "unreadable" };
  const root = decodeProtobuf(blob);
  if (!root) return { ok: false, reason: "unreadable" };
  const outerEntries = root.get(1);
  if (!outerEntries?.length) return { ok: true, row: null, reason: "missing_usage" };
  const outerEntry = outerEntries.at(-1);
  if (outerEntry.wireType !== 2) return { ok: false, reason: "unreadable" };
  const outer = decodeProtobuf(outerEntry.value);
  if (!outer) return { ok: false, reason: "unreadable" };

  const usageEntries = outer.get(4);
  if (!usageEntries?.length) return { ok: true, row: null, reason: "missing_usage" };
  const usageEntry = usageEntries.at(-1);
  if (usageEntry.wireType !== 2) return { ok: false, reason: "unreadable" };
  const usage = decodeProtobuf(usageEntry.value);
  if (!usage) return { ok: false, reason: "unreadable" };

  const labels = agyLabels(outer, sanitize);
  if (!labels) return { ok: false, reason: "unreadable" };
  const { model, rawRequestId, rawCascadeId, rawStep, lastStep } = labels;
  const tsEntry = usage.get(7)?.at(-1);
  const iso = decodeAgyTimestamp(tsEntry?.value) ?? timeFor?.(lastStep);
  if (!iso && !tsEntry) return { ok: true, row: null, reason: "missing_usage" };
  const day = dayOf(iso);
  if (!day) return { ok: false, reason: "unreadable" };

  const readCounter = (field, stored) => {
    const entries = usage.get(field);
    if (!entries?.length) return { present: false, value: stored ?? 0, ok: true, overflow: false };
    const entry = entries.at(-1);
    if (entry.wireType !== 0) return { present: true, value: 0, ok: false, overflow: false };
    if (entry.value > MAX_SAFE_BIG) return { present: true, value: 0, ok: false, overflow: true };
    return { present: true, value: Math.max(stored ?? 0, Number(entry.value)), ok: true, overflow: false };
  };

  const f1 = readCounter(1, previous?.input);
  const f2 = readCounter(2, previous?.cache_read);
  const f3 = readCounter(3, previous?.output);
  const f6 = readCounter(6, previous?.agy_f6);
  const f9 = readCounter(9, previous?.agy_f9);
  const f10 = readCounter(10, previous?.agy_f10);
  const counters = [f1, f2, f3, f6, f9, f10];
  if (counters.some((c) => !c.ok)) {
    return { ok: false, reason: counters.some((c) => c.overflow) ? "unsafe_totals" : "unreadable" };
  }
  if (counters.every((c) => !c.present)) {
    return { ok: true, row: null, reason: "missing_usage" };
  }
  const countedValue = safeAdd(f1.value, f3.value);
  if (countedValue === null || safeAdd(countedValue, f2.value) === null) {
    return { ok: false, reason: "unsafe_totals" };
  }

  return {
    ok: true,
    iso,
    requestRef: agyGenerationKeys({ request_id: rawRequestId })[0] ?? null,
    generationKeys: agyGenerationKeys({ request_id: rawRequestId, cascade_id: rawCascadeId, step: rawStep }),
    row: {
      day,
      agent: "agy",
      model,
      worktree: "",
      agent_id: "",
      input: f1.value,
      output: f3.value,
      cache_read: f2.value,
      cache_read_reported: f2.present ? 1 : (previous?.cache_read_reported ?? 0),
      cache_read_daily: f2.value,
      cache_creation: 0,
      reasoning: 0,
      counted: countedValue,
      messages: 1,
      agy_f6: f6.value,
      agy_f9: f9.value,
      agy_f10: f10.value,
    },
  };
}

function createAgyAggregator({
  timeFor,
  sanitize = storageSafe,
  maxBlobBytes = MAX_AGY_BLOB_BYTES,
  existingDayTotals = null,
  loadDayTotal = null,
  existingSession = null,
} = {}) {
  const rowsMap = new Map();
  const dayTotals = new Map();
  if (existingDayTotals) {
    for (const [dayKey, totals] of existingDayTotals) {
      dayTotals.set(dayKey, totals ? { ...totals } : null);
    }
  }
  const generationKeys = new Set();
  let unreadable = 0;
  let missingUsage = 0;
  let unsafeTotals = 0;
  let invalidIdx = 0;
  let lastIdx = null;
  let firstIdx = null;
  let firstHash = null;
  let session = null;
  let cumulativeSession = existingSession ? (existingSession.unsafe ? { unsafe: true } : { ...existingSession }) : null;
  return {
    add({ idx, data, byte_len = null }, parsedGeneration) {
      const safeIdx = toSafeInt(idx);
      if (safeIdx === null) {
        invalidIdx++;
        return;
      }
      if (firstIdx === null) {
        firstIdx = safeIdx;
        firstHash = hashRowMarker(data, byte_len);
      }
      lastIdx = safeIdx;
      if (!(data instanceof Uint8Array) || data.byteLength > maxBlobBytes) {
        unreadable++;
        return;
      }
      const parsed = parsedGeneration ?? parseAgyGeneration(data, { sanitize, maxBlobBytes, timeFor });
      if (!parsed.ok) {
        if (parsed.reason === "unsafe_totals") unsafeTotals++;
        else unreadable++;
        return;
      }
      const row = parsed.row;
      if (!row) {
        missingUsage++;
        return;
      }
      const dayKey = `${row.day}|${row.agent}`;
      if (!dayTotals.has(dayKey)) {
        const loaded = loadDayTotal ? loadDayTotal(row.day, row.agent) : zeroFields(DAILY_SUM_FIELDS);
        dayTotals.set(dayKey, loaded ? { ...loaded } : null);
      }
      const existingDay = dayTotals.get(dayKey);
      if (existingDay === null) {
        unsafeTotals++;
        return;
      }
      const nextDayTotal = safeAddFields(existingDay, row, DAILY_SUM_FIELDS);
      if (!nextDayTotal || !validRowCounts(nextDayTotal)) {
        unsafeTotals++;
        return;
      }
      let nextCumulativeSession = cumulativeSession;
      if (parsed.iso) {
        if (cumulativeSession?.unsafe) {
          unsafeTotals++;
          return;
        }
        const sumSession = safeAddFields(cumulativeSession ?? zeroFields(SESSION_SUM_FIELDS), row, SESSION_SUM_FIELDS);
        if (!sumSession || !validSessionCounts(sumSession)) {
          unsafeTotals++;
          return;
        }
        nextCumulativeSession = sumSession;
      }
      const key = `${row.day}|${row.agent}|${row.model}|${row.worktree}|${row.agent_id}`;
      const existing = rowsMap.get(key);
      const nextRowCounts = existing ? safeAddFields(existing, row, DAILY_SUM_FIELDS) : row;
      if (!nextRowCounts || !validRowCounts(nextRowCounts)) {
        unsafeTotals++;
        return;
      }

      dayTotals.set(dayKey, nextDayTotal);
      if (existing) {
        Object.assign(existing, nextRowCounts);
      } else {
        rowsMap.set(key, row);
      }
      for (const genKey of parsed.generationKeys ?? []) generationKeys.add(genKey);
      if (parsed.iso) {
        cumulativeSession = nextCumulativeSession;
        if (!session) {
          session = {
            agent: "agy",
            started_at: parsed.iso,
            ended_at: parsed.iso,
            ended_ms: Date.parse(parsed.iso),
            model: row.model,
            input: row.input,
            output: row.output,
            cache_read: row.cache_read,
            cache_read_reported: row.cache_read_reported,
            counted: row.counted,
            messages: row.messages,
          };
        } else {
          if (parsed.iso < session.started_at) session.started_at = parsed.iso;
          if (parsed.iso > session.ended_at) {
            session.ended_at = parsed.iso;
            session.ended_ms = Date.parse(parsed.iso);
          }
          if (row.model !== "unknown") session.model = row.model;
          session.input += row.input;
          session.output += row.output;
          session.cache_read += row.cache_read;
          session.cache_read_reported += row.cache_read_reported;
          session.counted += row.counted;
          session.messages += row.messages;
        }
      }
    },
    finish() {
      return {
        rows: [...rowsMap.values()],
        session,
        generationKeys: [...generationKeys],
        unreadable,
        missingUsage,
        unsafeTotals,
        invalidIdx,
        lastIdx,
        firstIdx,
        firstHash,
      };
    },
  };
}

const SCHEMA = `
  CREATE TABLE IF NOT EXISTS token_source_files(
    path TEXT PRIMARY KEY, size INTEGER NOT NULL, mtime_ms INTEGER NOT NULL, offset INTEGER NOT NULL, ctx TEXT NOT NULL
  );
  CREATE TABLE IF NOT EXISTS token_source_daily(
    path TEXT NOT NULL REFERENCES token_source_files(path) ON DELETE CASCADE, day TEXT NOT NULL, agent TEXT NOT NULL,
    model TEXT NOT NULL, worktree TEXT NOT NULL, agent_id TEXT NOT NULL,
    input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL, cache_read_reported INTEGER NOT NULL DEFAULT 0,
    cache_read_daily INTEGER NOT NULL DEFAULT 0,
    cache_creation INTEGER NOT NULL, reasoning INTEGER NOT NULL, counted INTEGER NOT NULL, messages INTEGER NOT NULL,
    agy_f6 INTEGER NOT NULL DEFAULT 0, agy_f9 INTEGER NOT NULL DEFAULT 0, agy_f10 INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY(path,day,agent,model,worktree)
  );
  CREATE INDEX IF NOT EXISTS token_source_day ON token_source_daily(day);
  CREATE INDEX IF NOT EXISTS token_source_day_agent ON token_source_daily(day, agent);
  -- Subagents whose ai-log answer already carries usage: the transcript row would count them twice.
  CREATE TABLE IF NOT EXISTS token_source_covered(name TEXT PRIMARY KEY, agent_id TEXT);
  -- Privacy-safe per-conversation session activity (start, end, model and token totals only; never text).
  CREATE TABLE IF NOT EXISTS token_source_sessions(
    path TEXT PRIMARY KEY REFERENCES token_source_files(path) ON DELETE CASCADE,
    session_id TEXT NOT NULL, agent TEXT NOT NULL, started_at TEXT NOT NULL, ended_at TEXT NOT NULL,
    ended_ms INTEGER NOT NULL, model TEXT NOT NULL,
    input INTEGER NOT NULL, output INTEGER NOT NULL, cache_read INTEGER NOT NULL,
    cache_read_reported INTEGER NOT NULL DEFAULT 0, counted INTEGER NOT NULL, messages INTEGER NOT NULL
  );
  CREATE INDEX IF NOT EXISTS token_source_sessions_ended ON token_source_sessions(agent, ended_ms DESC, session_id DESC);
  -- Sanitized diagnostics per source file (file name hash, counts, reason; never raw filenames or content).
  CREATE TABLE IF NOT EXISTS token_source_diagnostics(
    path TEXT NOT NULL, source TEXT NOT NULL, file_hash TEXT NOT NULL, reason TEXT NOT NULL, count INTEGER NOT NULL,
    PRIMARY KEY(path, reason)
  );
  -- Opaque SHA-256 generation keys for cross-source deduplication (never raw IDs or content).
  CREATE TABLE IF NOT EXISTS token_source_generations(
    path TEXT NOT NULL REFERENCES token_source_files(path) ON DELETE CASCADE,
    gen_key TEXT NOT NULL,
    PRIMARY KEY(path, gen_key)
  );
  CREATE INDEX IF NOT EXISTS token_source_gen_key ON token_source_generations(gen_key);
`;

// The tables are created here, not in the numbered migrations: they are derived, re-creatable import state.
export class TokenSourceStore {
  constructor({ db, write = (action) => transaction(db, action), hostRoot = null, sanitize = storageSafe, onAggregate = null }) {
    Object.assign(this, { db, write, hostRoot, sanitize, onAggregate });
    this.write(() => { this.db.exec(SCHEMA); this.migrateColumns(); ensureAgySchema(this.db); this.scrubContexts(); });
    this.scanDays = {};
    this.codexMounted = null;
    this.agyMounted = null;
    this.cache = null;
    this.version = 0;
  }

  // migrateColumns: databases created before #2297 lack `cache_read_reported` (a stored positive `cache_read` proves at
  // least one record reported cached input; zero is ambiguous and stays 0, i.e. null in K-08). Databases created before
  // #2311 lack `cache_read_daily` and copy the stored `cache_read` so already-stored rows keep their previous figure.
  migrateColumns() {
    const columns = new Set(
      this.db.prepare("PRAGMA table_info(token_source_daily)").all().map((column) => column.name),
    );
    if (!columns.has("cache_read_reported")) {
      this.db.exec("ALTER TABLE token_source_daily ADD COLUMN cache_read_reported INTEGER NOT NULL DEFAULT 0");
      this.db.exec("UPDATE token_source_daily SET cache_read_reported=1 WHERE cache_read>0");
    }
    if (!columns.has("cache_read_daily")) {
      this.db.exec("ALTER TABLE token_source_daily ADD COLUMN cache_read_daily INTEGER NOT NULL DEFAULT 0");
      this.db.exec("UPDATE token_source_daily SET cache_read_daily=cache_read");
    }
    for (const col of ["agy_f6", "agy_f9", "agy_f10"]) {
      if (!columns.has(col)) {
        this.db.exec(`ALTER TABLE token_source_daily ADD COLUMN ${col} INTEGER NOT NULL DEFAULT 0`);
      }
    }
  }

  // scrubContexts: imports before #948 PR 2 kept the raw working directory in the saved context. It is replaced by the
  // worktree name (or marks the session foreign) and removed; idempotent, a no-op once no context carries a cwd.
  scrubContexts() {
    const rows = this.db.prepare("SELECT path,ctx FROM token_source_files WHERE json_extract(ctx,'$.cwd') IS NOT NULL").all();
    const update = this.db.prepare("UPDATE token_source_files SET ctx=? WHERE path=?");
    for (const row of rows) {
      const ctx = JSON.parse(row.ctx);
      const tree = this.hostRoot ? workTree(ctx.cwd, this.hostRoot) : null;
      delete ctx.cwd;
      ctx.tree ??= tree;
      if (ctx.tree === null) ctx.foreign = true;
      update.run(JSON.stringify(ctx), row.path);
    }
  }

  // codexAvailable: the Codex session folder is mounted, readable and holds session files. Until the first scan, the
  // presence of imported rows decides.
  codexAvailable() { return this.codexMounted ?? this.hasAgent("codex"); }

  // agyAvailable / agyState: whether the configured agy conversations folder is currently present and holds databases.
  // Previously imported rows remain visible even when the folder is later absent ("not connected now").
  agyAvailable() { return this.agyMounted ?? this.hasAgent("agy"); }

  agyState() {
    const hasImported = this.hasAgent("agy");
    const connected = this.agyMounted === null ? hasImported : Boolean(this.agyMounted);
    return {
      connected,
      has_imported: hasImported,
      state: connected ? "connected" : "not connected",
      status: connected ? "connected" : hasImported ? "not connected now" : "not connected",
    };
  }

  file(path) {
    const row = this.db.prepare("SELECT * FROM token_source_files WHERE path=?").get(path);
    return row ? { ...row, ctx: JSON.parse(row.ctx) } : null;
  }

  paths() { return this.db.prepare("SELECT path FROM token_source_files").all().map((row) => row.path); }

  // usageDayAgentTotal: cumulative sums for a single affected (day, agent) group using the (day, agent) index.
  // Returns zeroFields when absent, or null if any stored sum already exceeds Number.MAX_SAFE_INTEGER.
  usageDayAgentTotal(day, agent, excludePath = null) {
    this.onAggregate?.({ scope: "group", day, agent, excludePath });
    const stmt = excludePath
      ? this.db.prepare(`SELECT COUNT(*) n,TOTAL(input) input,TOTAL(output) output,TOTAL(cache_read) cache_read,
          TOTAL(cache_read_reported) cache_read_reported,TOTAL(cache_read_daily) cache_read_daily,
          TOTAL(cache_creation) cache_creation,TOTAL(reasoning) reasoning,TOTAL(counted) counted,TOTAL(messages) messages,
          TOTAL(agy_f6) agy_f6,TOTAL(agy_f9) agy_f9,TOTAL(agy_f10) agy_f10
          FROM token_source_usage WHERE day=? AND agent=? AND path!=?`)
      : this.db.prepare(`SELECT COUNT(*) n,TOTAL(input) input,TOTAL(output) output,TOTAL(cache_read) cache_read,
          TOTAL(cache_read_reported) cache_read_reported,TOTAL(cache_read_daily) cache_read_daily,
          TOTAL(cache_creation) cache_creation,TOTAL(reasoning) reasoning,TOTAL(counted) counted,TOTAL(messages) messages,
          TOTAL(agy_f6) agy_f6,TOTAL(agy_f9) agy_f9,TOTAL(agy_f10) agy_f10
          FROM token_source_usage WHERE day=? AND agent=?`);
    stmt.setReadBigInts?.(true);
    const row = excludePath ? stmt.get(day, agent, excludePath) : stmt.get(day, agent);
    if (!row || row.n === 0 || row.n === 0n) return zeroFields(DAILY_SUM_FIELDS);
    const converted = {};
    for (const field of DAILY_SUM_FIELDS) {
      const value = toSafeInt(row[field]);
      if (value === null) return null;
      converted[field] = value;
    }
    return validRowCounts(converted) ? converted : null;
  }

  // dayTotals: cumulative sums per (day, agent) across token_source_usage for pre-commit safe-integer validation.
  // An entry whose stored sum already exceeds Number.MAX_SAFE_INTEGER is recorded as null.
  dayTotals(excludePath = null) {
    this.onAggregate?.({ scope: "full", excludePath });
    const stmt = excludePath
      ? this.db.prepare(`SELECT day,agent,TOTAL(input) input,TOTAL(output) output,TOTAL(cache_read) cache_read,
          TOTAL(cache_read_reported) cache_read_reported,TOTAL(cache_read_daily) cache_read_daily,
          TOTAL(cache_creation) cache_creation,TOTAL(reasoning) reasoning,TOTAL(counted) counted,TOTAL(messages) messages,
          TOTAL(agy_f6) agy_f6,TOTAL(agy_f9) agy_f9,TOTAL(agy_f10) agy_f10
          FROM token_source_usage WHERE path!=? GROUP BY day,agent`)
      : this.db.prepare(`SELECT day,agent,TOTAL(input) input,TOTAL(output) output,TOTAL(cache_read) cache_read,
          TOTAL(cache_read_reported) cache_read_reported,TOTAL(cache_read_daily) cache_read_daily,
          TOTAL(cache_creation) cache_creation,TOTAL(reasoning) reasoning,TOTAL(counted) counted,TOTAL(messages) messages,
          TOTAL(agy_f6) agy_f6,TOTAL(agy_f9) agy_f9,TOTAL(agy_f10) agy_f10
          FROM token_source_usage GROUP BY day,agent`);
    stmt.setReadBigInts?.(true);
    const totals = new Map();
    const rows = excludePath ? stmt.all(excludePath) : stmt.all();
    for (const row of rows) {
      const converted = {};
      let safe = true;
      for (const field of DAILY_SUM_FIELDS) {
        const value = toSafeInt(row[field]);
        if (value === null) { safe = false; break; }
        converted[field] = value;
      }
      totals.set(`${row.day}|${row.agent}`, safe && validRowCounts(converted) ? converted : null);
    }
    return totals;
  }

  // dayAgentTotal: cumulative sums for a single affected (day, agent) group using the (day, agent) index.
  // Returns zeroFields when absent, or null if any stored sum already exceeds Number.MAX_SAFE_INTEGER.
  dayAgentTotal(day, agent, excludePath = null) {
    if (agent === "agy") return this.usageDayAgentTotal(day, agent, excludePath);
    this.onAggregate?.({ scope: "group", day, agent, excludePath });
    const stmt = excludePath
      ? this.db.prepare(`SELECT COUNT(*) n,SUM(input) input,SUM(output) output,SUM(cache_read) cache_read,
          SUM(cache_read_reported) cache_read_reported,SUM(cache_read_daily) cache_read_daily,
          SUM(cache_creation) cache_creation,SUM(reasoning) reasoning,SUM(counted) counted,SUM(messages) messages,
          SUM(agy_f6) agy_f6,SUM(agy_f9) agy_f9,SUM(agy_f10) agy_f10
          FROM token_source_daily WHERE day=? AND agent=? AND path!=?`)
      : this.db.prepare(`SELECT COUNT(*) n,SUM(input) input,SUM(output) output,SUM(cache_read) cache_read,
          SUM(cache_read_reported) cache_read_reported,SUM(cache_read_daily) cache_read_daily,
          SUM(cache_creation) cache_creation,SUM(reasoning) reasoning,SUM(counted) counted,SUM(messages) messages,
          SUM(agy_f6) agy_f6,SUM(agy_f9) agy_f9,SUM(agy_f10) agy_f10
          FROM token_source_daily WHERE day=? AND agent=?`);
    stmt.setReadBigInts?.(true);
    const row = excludePath ? stmt.get(day, agent, excludePath) : stmt.get(day, agent);
    if (!row || row.n === 0 || row.n === 0n) return zeroFields(DAILY_SUM_FIELDS);
    const converted = {};
    for (const field of DAILY_SUM_FIELDS) {
      const value = toSafeInt(row[field]);
      if (value === null) return null;
      converted[field] = value;
    }
    return validRowCounts(converted) ? converted : null;
  }

  // sessionTotals: cumulative session sums for one source path, for pre-commit safe-integer validation.
  sessionTotals(path) {
    const stmt = this.db.prepare(`SELECT input,output,cache_read,cache_read_reported,counted,messages
      FROM token_source_sessions WHERE path=?`);
    stmt.setReadBigInts?.(true);
    const row = stmt.get(path);
    if (!row) return null;
    const converted = {};
    for (const field of SESSION_SUM_FIELDS) {
      const value = toSafeInt(row[field]);
      if (value === null) return { unsafe: true };
      converted[field] = value;
    }
    return validSessionCounts(converted) ? converted : { unsafe: true };
  }

  // apply commits rows, session activity, diagnostics, generation keys, offset and context together: a crash replays
  // a chunk completely or not at all. Derived and cumulative totals are validated against Number.MAX_SAFE_INTEGER
  // before committing; unsafe records are skipped and diagnosed.
  apply(
    path,
    { size, mtime_ms, offset, ctx },
    rows,
    { reset = false, session = null, diagnostics = [], generationKeys = [], dayTotalsCache = null, previousFirst = null } = {},
  ) {
    if (!isSafeCount(size) || !Number.isSafeInteger(mtime_ms) || !isSafeOffset(offset)) {
      throw new RangeError("Invalid token source file metadata");
    }
    const sanitizedInputCtx = ctx && typeof ctx === "object" && !Array.isArray(ctx) ? { ...ctx } : {};
    if (
      Object.hasOwn(sanitizedInputCtx, "last_idx")
      && sanitizedInputCtx.last_idx !== null
      && toSafeInt(sanitizedInputCtx.last_idx) === null
    ) {
      sanitizedInputCtx.last_idx = null;
    }
    if (
      Object.hasOwn(sanitizedInputCtx, "first_idx")
      && sanitizedInputCtx.first_idx !== null
      && toSafeInt(sanitizedInputCtx.first_idx) === null
    ) {
      sanitizedInputCtx.first_idx = null;
    }
    let invalidatedKeys = [];
    let localDayTotals = new Map();
    this.write(() => {
      invalidatedKeys = [];
      localDayTotals = new Map();
      const invalidatedSet = new Set();
      if (reset) {
        if (dayTotalsCache) {
          const oldGroups = this.db.prepare("SELECT DISTINCT day, agent FROM token_source_daily WHERE path=?").all(path);
          for (const group of oldGroups) {
            const dayKey = `${group.day}|${group.agent}`;
            invalidatedKeys.push(dayKey);
            invalidatedSet.add(dayKey);
          }
        }
        this.db.prepare("DELETE FROM token_source_daily WHERE path=?").run(path);
        this.db.prepare("DELETE FROM token_source_sessions WHERE path=?").run(path);
        this.db.prepare("DELETE FROM token_source_generations WHERE path=?").run(path);
        this.db.prepare("DELETE FROM token_source_files WHERE path=?").run(path);
        this.db.prepare("DELETE FROM token_source_diagnostics WHERE path=?").run(path);
      } else {
        this.db.prepare("DELETE FROM token_source_diagnostics WHERE path=? AND reason IN ('unreadable_database','oversized_database','missing_table','legacy_source_changed','legacy_skipped_rows')").run(path);
        if (!sanitizedInputCtx.missing_table) {
          this.db.prepare("DELETE FROM token_source_diagnostics WHERE path=? AND reason='missing_gen_metadata_table'").run(path);
        }
        if (!sanitizedInputCtx.unsupported_schema) {
          this.db.prepare("DELETE FROM token_source_diagnostics WHERE path=? AND reason='unsupported_schema'").run(path);
        }
      }
      // Remove only the previous first generation, atomically with its updated contribution.
      if (previousFirst) {
        const subtract = (table, fields, where, ...params) => {
          const assignments = fields.map(field => `${field}=${field}-?`).join(",");
          const guards = fields.map(field => `${field}>=?`).join(" AND ");
          const values = fields.map(field => previousFirst[field]);
          const result = this.db.prepare(`UPDATE ${table} SET ${assignments} WHERE path=? AND ${where} AND ${guards}`)
            .run(...values, path, ...params, ...values);
          if (result.changes !== 1) throw new RangeError("Inconsistent legacy agy totals");
        };
        subtract("token_source_daily", DAILY_SUM_FIELDS, "day=? AND agent='agy' AND model=? AND worktree=''",
          previousFirst.day, previousFirst.model);
        subtract("token_source_sessions", SESSION_SUM_FIELDS, "agent='agy'");
        invalidatedSet.add(`${previousFirst.day}|agy`);
      }
      const existingSession = session ? this.sessionTotals(path) : null;
      const acceptedRows = [];
      let rejectedUnsafe = 0;
      for (const r of rows) {
        const normalized = {
          ...r,
          cache_read_reported: r.cache_read_reported ?? 0,
          cache_read_daily: r.cache_read_daily ?? r.cache_read,
          agy_f6: r.agy_f6 ?? 0,
          agy_f9: r.agy_f9 ?? 0,
          agy_f10: r.agy_f10 ?? 0,
        };
        if (!validRowCounts(normalized)) {
          rejectedUnsafe++;
          continue;
        }
        const dayKey = `${normalized.day}|${normalized.agent}`;
        if (!localDayTotals.has(dayKey)) {
          if (dayTotalsCache && !invalidatedSet.has(dayKey) && dayTotalsCache.has(dayKey)) {
            const cached = dayTotalsCache.get(dayKey);
            localDayTotals.set(dayKey, cached ? { ...cached } : null);
          } else {
            const loaded = this.dayAgentTotal(normalized.day, normalized.agent);
            localDayTotals.set(dayKey, loaded ? { ...loaded } : null);
          }
        }
        const currentDay = localDayTotals.get(dayKey);
        if (currentDay === null) {
          rejectedUnsafe++;
          continue;
        }
        const nextDay = safeAddFields(currentDay, normalized, DAILY_SUM_FIELDS);
        if (!nextDay || !validRowCounts(nextDay)) {
          rejectedUnsafe++;
          continue;
        }
        localDayTotals.set(dayKey, nextDay);
        acceptedRows.push(normalized);
      }
      let acceptedSession = null;
      if (session) {
        const normalizedSession = {
          ...session,
          cache_read_reported: session.cache_read_reported ?? 0,
        };
        const nextSession = !existingSession?.unsafe && validSessionCounts(normalizedSession)
          ? safeAddFields(existingSession ?? zeroFields(SESSION_SUM_FIELDS), normalizedSession, SESSION_SUM_FIELDS)
          : null;
        if (nextSession && validSessionCounts(nextSession)) {
          acceptedSession = normalizedSession;
        } else if (rejectedUnsafe === 0) {
          rejectedUnsafe++;
        }
      }
      const allDiagnostics = [...diagnostics];
      if (rejectedUnsafe > 0) {
        const colon = typeof path === "string" ? path.indexOf(":") : -1;
        const source = colon > 0 ? path.slice(0, colon) : "source";
        allDiagnostics.push({ source, file_hash: hashFileKey(path), reason: "unsafe_totals", count: rejectedUnsafe });
      }
      if (previousFirst && rejectedUnsafe) throw new RangeError("Unsafe legacy agy update");
      const safeCtx = this.sanitize(sanitizedInputCtx);
      this.db.prepare("INSERT INTO token_source_files(path,size,mtime_ms,offset,ctx) VALUES(?,?,?,?,?) ON CONFLICT(path) DO UPDATE SET size=excluded.size,mtime_ms=excluded.mtime_ms,offset=excluded.offset,ctx=excluded.ctx")
        .run(path, size, mtime_ms, offset, JSON.stringify(safeCtx));
      const upsert = this.db.prepare(`INSERT INTO token_source_daily(path,day,agent,model,worktree,agent_id,input,output,cache_read,cache_read_reported,cache_read_daily,cache_creation,reasoning,counted,messages,agy_f6,agy_f9,agy_f10) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)
        ON CONFLICT(path,day,agent,model,worktree) DO UPDATE SET input=input+excluded.input,output=output+excluded.output,cache_read=cache_read+excluded.cache_read,
        cache_read_reported=cache_read_reported+excluded.cache_read_reported,cache_read_daily=cache_read_daily+excluded.cache_read_daily,cache_creation=cache_creation+excluded.cache_creation,reasoning=reasoning+excluded.reasoning,counted=counted+excluded.counted,messages=messages+excluded.messages,
        agy_f6=agy_f6+excluded.agy_f6,agy_f9=agy_f9+excluded.agy_f9,agy_f10=agy_f10+excluded.agy_f10`);
      for (const r of acceptedRows) {
        const model = safeModel(r.model, this.sanitize);
        const tree = safePolicyText(r.worktree, this.sanitize);
        const agentId = safePolicyText(r.agent_id, this.sanitize);
        upsert.run(path, r.day, r.agent, model, tree, agentId, r.input, r.output, r.cache_read, r.cache_read_reported, r.cache_read_daily, r.cache_creation, r.reasoning, r.counted, r.messages, r.agy_f6, r.agy_f9, r.agy_f10);
      }
      if (acceptedSession) {
        const sessionModel = safeModel(acceptedSession.model, this.sanitize);
        this.db.prepare(`INSERT INTO token_source_sessions(path,session_id,agent,started_at,ended_at,ended_ms,model,input,output,cache_read,cache_read_reported,counted,messages)
          VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)
          ON CONFLICT(path) DO UPDATE SET
            started_at=CASE WHEN excluded.started_at<token_source_sessions.started_at THEN excluded.started_at ELSE token_source_sessions.started_at END,
            ended_at=CASE WHEN excluded.ended_at>token_source_sessions.ended_at THEN excluded.ended_at ELSE token_source_sessions.ended_at END,
            ended_ms=CASE WHEN excluded.ended_ms>token_source_sessions.ended_ms THEN excluded.ended_ms ELSE token_source_sessions.ended_ms END,
            model=CASE WHEN excluded.model!='unknown' THEN excluded.model ELSE token_source_sessions.model END,
            input=token_source_sessions.input+excluded.input,
            output=token_source_sessions.output+excluded.output,
            cache_read=token_source_sessions.cache_read+excluded.cache_read,
            cache_read_reported=token_source_sessions.cache_read_reported+excluded.cache_read_reported,
            counted=token_source_sessions.counted+excluded.counted,
            messages=token_source_sessions.messages+excluded.messages`)
          .run(path, sessionIdOf(path), acceptedSession.agent, acceptedSession.started_at, acceptedSession.ended_at, acceptedSession.ended_ms, sessionModel, acceptedSession.input, acceptedSession.output, acceptedSession.cache_read, acceptedSession.cache_read_reported, acceptedSession.counted, acceptedSession.messages);
      }
      for (const diag of allDiagnostics) {
        if (diag.reason === "missing_gen_metadata_table" || diag.reason === "unsupported_schema") {
          this.db.prepare("INSERT INTO token_source_diagnostics(path,source,file_hash,reason,count) VALUES(?,?,?,?,?) ON CONFLICT(path,reason) DO UPDATE SET count=excluded.count,file_hash=excluded.file_hash")
            .run(path, diag.source, diag.file_hash, diag.reason, diag.count);
        } else {
          this.db.prepare("INSERT INTO token_source_diagnostics(path,source,file_hash,reason,count) VALUES(?,?,?,?,?) ON CONFLICT(path,reason) DO UPDATE SET count=token_source_diagnostics.count+excluded.count,file_hash=excluded.file_hash")
            .run(path, diag.source, diag.file_hash, diag.reason, diag.count);
        }
      }
      if (generationKeys.length > 0) {
        const insertGen = this.db.prepare("INSERT OR IGNORE INTO token_source_generations(path,gen_key) VALUES(?,?)");
        for (const genKey of generationKeys) insertGen.run(path, genKey);
      }
    });
    if (dayTotalsCache) {
      for (const dayKey of invalidatedKeys) dayTotalsCache.delete(dayKey);
      for (const [dayKey, totals] of localDayTotals) dayTotalsCache.set(dayKey, totals ? { ...totals } : null);
    }
    this.cache = null;
    this.version++;
  }

  recordDiagnostic(path, { source, file_hash, reason, count: n = 1, lockFirst = false }) {
    let changed = false;
    this.write(() => {
      if (lockFirst) {
        changed = this.db.prepare(`UPDATE token_source_files SET ctx=json_set(ctx,'$.first_locked',1)
          WHERE path=? AND json_extract(ctx,'$.first_locked') IS NOT 1`).run(path).changes > 0;
      }
      const existing = this.db.prepare("SELECT count, file_hash FROM token_source_diagnostics WHERE path=? AND reason=?").get(path, reason);
      if (existing && existing.count === n && existing.file_hash === file_hash) return;
      this.db.prepare("INSERT INTO token_source_diagnostics(path,source,file_hash,reason,count) VALUES(?,?,?,?,?) ON CONFLICT(path,reason) DO UPDATE SET count=excluded.count,file_hash=excluded.file_hash")
        .run(path, source, file_hash, reason, n);
      changed = true;
    });
    if (changed) { this.cache = null; this.version++; }
    return changed;
  }

  forget(path) {
    this.write(() => {
      this.db.prepare("DELETE FROM token_source_daily WHERE path=?").run(path);
      this.db.prepare("DELETE FROM token_source_sessions WHERE path=?").run(path);
      this.db.prepare("DELETE FROM token_source_generations WHERE path=?").run(path);
      this.db.prepare("DELETE FROM token_source_files WHERE path=?").run(path);
      this.db.prepare("DELETE FROM token_source_diagnostics WHERE path=?").run(path);
    });
    this.cache = null;
    this.version++;
  }

  coveredNames() { return new Set(this.db.prepare("SELECT name FROM token_source_covered").all().map((row) => row.name)); }

  // hasAgent: whether any usage of the agent was imported from a source file, i.e. its source exists and is readable.
  hasAgent(agent) { return Boolean(this.db.prepare("SELECT 1 FROM token_source_usage WHERE agent=? AND messages>0 LIMIT 1").get(agent)); }

  cover(entries) {
    if (entries.length === 0) return;
    this.write(() => { for (const [name, agentId] of entries) this.db.prepare("INSERT OR IGNORE INTO token_source_covered(name,agent_id) VALUES(?,?)").run(name, agentId); });
    this.cache = null;
    this.version++;
  }

  // rows: per day, agent, model and worktree. Subagents already counted from the ai-log are left out.
  rows() {
    const stmt = this.db.prepare(`SELECT day,agent,model,worktree,TOTAL(input) input,TOTAL(output) output,TOTAL(cache_read) cache_read,
      TOTAL(cache_read_reported) cache_read_reported,TOTAL(cache_creation) cache_creation,
      TOTAL(reasoning) reasoning,TOTAL(counted) counted,TOTAL(messages) messages FROM token_source_usage
      WHERE agent_id='' OR agent_id NOT IN (SELECT agent_id FROM token_source_covered WHERE agent_id IS NOT NULL)
      GROUP BY day,agent,model,worktree HAVING TOTAL(messages)>0 ORDER BY day,agent,model,worktree`);
    stmt.setReadBigInts?.(true);
    const out = [];
    for (const row of stmt.all()) {
      const converted = {
        day: row.day,
        agent: row.agent,
        model: row.model,
        worktree: row.worktree,
        input: toSafeInt(row.input),
        output: toSafeInt(row.output),
        cache_read: toSafeInt(row.cache_read),
        cache_read_reported: toSafeInt(row.cache_read_reported),
        cache_creation: toSafeInt(row.cache_creation),
        reasoning: toSafeInt(row.reasoning),
        counted: toSafeInt(row.counted),
        messages: toSafeInt(row.messages),
      };
      if (
        converted.input === null || converted.output === null || converted.cache_read === null
        || converted.cache_read_reported === null || converted.cache_creation === null
        || converted.reasoning === null || converted.counted === null || converted.messages === null
        || safeAdd(converted.counted, converted.cache_read) === null
      ) continue;
      out.push(converted);
    }
    return out;
  }

  // dailyUsage: counted and cached input tokens per day and agent, for the dashboard series (K-08).
  // Reads `cache_read_daily` (corrected Codex baseline across omissions); `rows()` keeps main-line `cache_read` for cost.
  // Local models (ollama) and records that omitted the cache counter keep cached null, never 0.
  dailyUsage() {
    this.cache ??= (() => {
      const days = new Map();
      const withCodex = this.codexAvailable();
      const stmt = this.db.prepare(`SELECT day,agent,TOTAL(cache_read_daily) cache_read_daily,
        TOTAL(cache_read_reported) cache_read_reported,TOTAL(counted) counted FROM token_source_usage
        WHERE agent_id='' OR agent_id NOT IN (SELECT agent_id FROM token_source_covered WHERE agent_id IS NOT NULL)
        GROUP BY day,agent HAVING TOTAL(messages)>0 ORDER BY day,agent`);
      stmt.setReadBigInts?.(true);
      const dailyRows = stmt.all();
      for (const row of dailyRows) {
        if (row.agent === "codex" && !withCodex) continue;
        const countedTotal = toSafeInt(row.counted);
        const cacheReadDaily = toSafeInt(row.cache_read_daily);
        const cacheReadReported = toSafeInt(row.cache_read_reported);
        if (
          countedTotal === null || cacheReadDaily === null || cacheReadReported === null
          || safeAdd(countedTotal, cacheReadDaily) === null
        ) continue;
        const day = days.get(row.day) ?? {};
        const cached = row.agent === "ollama"
          ? null
          : cacheReadReported > 0
            ? cacheReadDaily
            : null;
        day[row.agent] = { counted: countedTotal, cached };
        days.set(row.day, day);
      }
      return days;
    })();
    return this.cache;
  }

  // byDay: counted tokens per day and agent (kept for existing callers and tests).
  byDay() {
    const days = new Map();
    for (const [day, agents] of this.dailyUsage()) {
      days.set(day, Object.fromEntries(Object.entries(agents).map(([agent, usage]) => [agent, usage.counted])));
    }
    return days;
  }

  // agyExtras: raw extra counters (1.4.6, 1.4.9, 1.4.10) retained per day and model without entering cost.
  agyExtras() {
    const stmt = this.db.prepare(`SELECT day,model,TOTAL(agy_f6) agy_f6,TOTAL(agy_f9) agy_f9,TOTAL(agy_f10) agy_f10
      FROM token_source_usage WHERE agent='agy' GROUP BY day,model HAVING TOTAL(messages)>0 ORDER BY day,model`);
    stmt.setReadBigInts?.(true);
    const out = [];
    for (const row of stmt.all()) {
      const agy_f6 = toSafeInt(row.agy_f6);
      const agy_f9 = toSafeInt(row.agy_f9);
      const agy_f10 = toSafeInt(row.agy_f10);
      if (agy_f6 === null || agy_f9 === null || agy_f10 === null) continue;
      out.push({ day: row.day, model: row.model, agy_f6, agy_f9, agy_f10 });
    }
    return out;
  }

  // unreadableCount: total unreadable protobuf rows recorded for a source prefix (default "agy").
  unreadableCount(source = "agy") {
    const prefix = `${source}:`;
    const row = this.db.prepare("SELECT COALESCE(SUM(COALESCE(json_extract(ctx,'$.unreadable'),0)),0) n FROM token_source_files WHERE substr(path,1,?)=?").get(prefix.length, prefix);
    return row?.n ?? 0;
  }

  // diagnostics: sanitized records (file name hash, counts, reason) per source file; never raw filenames or content.
  diagnostics(source = null) {
    const rows = source
      ? this.db.prepare("SELECT source, file_hash, reason, count FROM token_source_diagnostics WHERE source=? ORDER BY source, reason, file_hash").all(source)
      : this.db.prepare("SELECT source, file_hash, reason, count FROM token_source_diagnostics ORDER BY source, reason, file_hash").all();
    if (!source || source === "agy") {
      const n = invalidTotals(this.db, DAILY_SUM_FIELDS);
      if (n) rows.push({ source: "agy", file_hash: hashFileKey("agy:aggregate"), reason: "invalid_counter", count: n });
    }
    return rows.map((row) => ({
      source: row.source,
      file_hash: row.file_hash,
      reason: row.reason,
      count: row.count,
    }));
  }

  // sessions: privacy-safe per-conversation activity records (start, end, model and token totals only; never text).
  sessions(agent = "agy") {
    const stmt = this.db.prepare(`SELECT session_id, agent, started_at, ended_at, model, input, output, cache_read, cache_read_reported, counted, messages
      FROM token_source_activity WHERE agent=? ORDER BY ended_ms DESC, session_id DESC`);
    stmt.setReadBigInts?.(true);
    const out = [];
    for (const row of stmt.all(agent)) {
      const input = toSafeInt(row.input);
      const output = toSafeInt(row.output);
      const cacheRead = toSafeInt(row.cache_read);
      const cacheReadReported = toSafeInt(row.cache_read_reported);
      const countedTotal = toSafeInt(row.counted);
      if (
        input === null || output === null || cacheRead === null || cacheReadReported === null || countedTotal === null
        || safeAdd(countedTotal, cacheRead) === null
      ) continue;
      out.push({
        id: row.session_id,
        time: row.ended_at,
        started_at: row.started_at,
        ended_at: row.ended_at,
        agent: row.agent,
        sender: row.agent,
        recipient: "session",
        model: safeModel(row.model, this.sanitize),
        event: "session",
        issue: null,
        issue_via: null,
        role: null,
        tokens: {
          input,
          output,
          ...(cacheReadReported > 0 ? { cache_read: cacheRead } : {}),
          total: countedTotal,
        },
        file: null,
        metadata_only: true,
      });
    }
    return out;
  }

  // agyGenerationKeys: opaque SHA-256 keys of imported agy generations for cross-source deduplication.
  agyGenerationKeys() {
    return generationKeys(this.db);
  }
}

export function readChunk(path, offset, length) {
  const fd = openSync(path, "r");
  try {
    const buffer = Buffer.alloc(length);
    const read = readSync(fd, buffer, 0, length, offset);
    return buffer.subarray(0, read);
  } finally { closeSync(fd); }
}

// readNew parses complete lines in [offset, size) chunk by chunk. The returned offset sits at 0 or immediately after
// the last consumed `\n`, with one exception: an unfinished legacy start in the middle of a line (`offset > 0` whose
// preceding byte is not `\n`) keeps its original offset unchanged until a `\n` arrives. When starting mid-line, the
// reader enters skip mode and discards the remainder up to the next `\n` without buffering or invoking `parser`; once
// a `\n` arrives, the offset advances immediately after it and normal parsing resumes on the next line. Any complete
// line whose UTF-8 byte length is within `maxLineBytes` (default `MAX_LINE_BYTES`) is parsed whole — memory for one
// line is a small multiple of `MAX_LINE_BYTES` (the bytes plus their decoded text and the parsed record); longer lines
// are skipped whole up to and including their newline and never held. An unfinished last line is neither parsed nor
// skipped so the next pass retries it.
export function readNew(
  path,
  offset,
  size,
  parser,
  ctx,
  { chunkBytes = CHUNK_BYTES, maxLineBytes = MAX_LINE_BYTES, read = readChunk } = {},
) {
  const rows = [];
  let state = ctx;
  let at = offset;
  if (offset >= size) return { rows, ctx: state, offset: at };

  let pos = offset;
  let lineAb = null;
  let lineBytes = 0;
  let skipping = false;

  const clearPending = () => {
    if (lineAb) {
      lineAb.transfer(0);
      lineAb = null;
    }
    lineBytes = 0;
  };

  const appendPending = (slice) => {
    const nextLen = lineBytes + slice.length;
    if (lineAb) lineAb.resize(nextLen);
    else lineAb = new ArrayBuffer(nextLen, { maxByteLength: maxLineBytes });
    new Uint8Array(lineAb, lineBytes, slice.length).set(slice);
    lineBytes = nextLen;
  };

  const consume = (text) => {
    const result = parser(text, state);
    rows.push(...result.rows);
    state = result.ctx;
  };

  const useDirectFd = read === readChunk;
  let fd = null;
  let scratchAb = null;
  let scratch = null;

  try {
    if (useDirectFd) {
      fd = openSync(path, "r");
      scratchAb = new ArrayBuffer(Math.min(chunkBytes, size - offset));
      scratch = Buffer.from(scratchAb);
    }

    if (offset > 0) {
      if (useDirectFd) {
        const prevRead = readSync(fd, scratch, 0, 1, offset - 1);
        if (prevRead === 0) return { rows, ctx: state, offset: at };
        if (scratch[0] !== 0x0a) skipping = true;
      } else {
        const prev = read(path, offset - 1, 1);
        if (prev.length === 0) return { rows, ctx: state, offset: at };
        if (prev[0] !== 0x0a) skipping = true;
      }
    }

    while (pos < size) {
      const chunkStart = pos;
      const toRead = Math.min(chunkBytes, size - pos);
      let buffer;
      if (useDirectFd) {
        const n = readSync(fd, scratch, 0, toRead, pos);
        if (n === 0) break;
        buffer = n === scratch.length ? scratch : scratch.subarray(0, n);
      } else {
        buffer = read(path, pos, toRead);
        if (buffer.length === 0) break;
      }
      pos += buffer.length;
      let cursor = 0;

      while (cursor < buffer.length) {
        if (skipping) {
          const nl = buffer.indexOf(0x0a, cursor);
          if (nl < 0) break;
          at = chunkStart + nl + 1;
          cursor = nl + 1;
          skipping = false;
          continue;
        }

        if (lineBytes > 0) {
          const nl = buffer.indexOf(0x0a, cursor);
          if (nl < 0) {
            if (lineBytes + buffer.length >= maxLineBytes) {
              clearPending();
              skipping = true;
            } else {
              appendPending(buffer);
            }
            break;
          }
          const piece = buffer.subarray(cursor, nl + 1);
          if (lineBytes + piece.length <= maxLineBytes) {
            appendPending(piece);
            const text = Buffer.from(lineAb, 0, lineBytes).toString("utf8");
            clearPending();
            consume(text);
          } else {
            clearPending();
          }
          at = chunkStart + nl + 1;
          cursor = nl + 1;
          continue;
        }

        const last = buffer.lastIndexOf(0x0a);
        if (last >= cursor && last - cursor + 1 <= maxLineBytes) {
          consume(buffer.subarray(cursor, last + 1).toString("utf8"));
          at = chunkStart + last + 1;
          cursor = last + 1;
          continue;
        }

        const nl = buffer.indexOf(0x0a, cursor);
        if (nl < 0) {
          const tail = buffer.subarray(cursor);
          if (tail.length >= maxLineBytes) {
            skipping = true;
          } else {
            appendPending(tail);
          }
          break;
        }
        const piece = buffer.subarray(cursor, nl + 1);
        if (piece.length <= maxLineBytes) consume(piece.toString("utf8"));
        at = chunkStart + nl + 1;
        cursor = nl + 1;
      }
    }
    return { rows, ctx: state, offset: at };
  } finally {
    clearPending();
    if (scratchAb) {
      scratchAb.transfer(0);
      scratchAb = null;
    }
    if (fd !== null) closeSync(fd);
  }
}

async function listFiles(root, depth, accept, onFailure) {
  const found = [];
  async function walk(dir, level) {
    let entries;
    try { entries = await readdir(dir, { withFileTypes: true }); } catch { onFailure(); return; }
    for (const entry of entries) {
      if (found.length >= MAX_FILES) { onFailure(); return; }
      if (entry.isSymbolicLink()) continue;
      const full = join(dir, entry.name);
      if (entry.isDirectory()) { if (level < depth) await walk(full, level + 1); }
      else if (entry.isFile() && accept(entry.name, level)) found.push(full);
    }
  }
  await walk(root, 0);
  return found.sort();
}

async function statRegular(path) {
  try {
    const info = await lstat(path);
    if (!info.isFile() || info.nlink !== 1) return null;
    return info;
  } catch (error) {
    if (error.code === "ENOENT") return null;
    throw error;
  }
}

async function copyRegularFile(src, dst, maxBytes) {
  const handle = await open(src, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.nlink !== 1) throw new Error("NOT_REGULAR");
    if (info.size > maxBytes) throw Object.assign(new Error("TOO_LARGE"), { code: "TOO_LARGE" });
    const out = await open(dst, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
    try {
      const buf = Buffer.alloc(65536);
      let pos = 0;
      for (;;) {
        const remaining = maxBytes - pos;
        const toRead = Math.min(buf.length, remaining + 1);
        const { bytesRead } = await handle.read(buf, 0, toRead, pos);
        if (bytesRead === 0) break;
        if (pos + bytesRead > maxBytes) throw Object.assign(new Error("TOO_LARGE"), { code: "TOO_LARGE" });
        let written = 0;
        while (written < bytesRead) {
          const res = await out.write(buf, written, bytesRead - written);
          written += res.bytesWritten;
        }
        pos += bytesRead;
      }
      return pos;
    } finally {
      await out.close();
    }
  } finally {
    await handle.close();
  }
}

async function readAgyDatabase(
  file,
  previous,
  tmpBase,
  key,
  {
    store = null,
    held = false,
    sanitize = storageSafe,
    maxCopyBytes = MAX_AGY_COPY_BYTES,
    maxBlobBytes = MAX_AGY_BLOB_BYTES,
    rowBatchSize = AGY_ROW_BATCH_SIZE,
    dayTotalsCache = null,
  } = {},
) {
  const fileHash = hashFileKey(key);
  const infoBefore = await statRegular(file);
  if (!infoBefore) return null;
  const walFile = `${file}-wal`;
  let walBefore = null;
  try {
    const w = await lstat(walFile);
    if (!w.isFile() || w.nlink !== 1) return null;
    walBefore = w;
  } catch (error) {
    if (error.code !== "ENOENT") return null;
  }
  const mtime_ms = Math.trunc(infoBefore.mtimeMs);
  const wal_size = walBefore ? walBefore.size : 0;
  const wal_mtime_ms = walBefore ? Math.trunc(walBefore.mtimeMs) : 0;
  const ino = infoBefore.ino;
  if (
    !held && previous && (!previous.ctx.first_hash || previous.ctx.first_generation === null ||
      Object.hasOwn(previous.ctx.first_generation ?? {}, "requestRef")) &&
    previous.size === infoBefore.size &&
    previous.mtime_ms === mtime_ms &&
    previous.ctx.ino === ino &&
    (previous.ctx.wal_size ?? 0) === wal_size &&
    (previous.ctx.wal_mtime_ms ?? 0) === wal_mtime_ms
  ) {
    return { skipped: true };
  }
  if (infoBefore.size + wal_size > maxCopyBytes) {
    return { failed: true, diagnostic: { source: "agy", file_hash: fileHash, reason: "oversized_database", count: 1 } };
  }

  await mkdir(tmpBase, { recursive: true, mode: 0o700 });
  const workDir = await mkdtemp(join(tmpBase, "agy-"));
  try {
    const copyDb = join(workDir, "conv.db");
    try {
      const copiedDb = await copyRegularFile(file, copyDb, maxCopyBytes);
      if (walBefore) await copyRegularFile(walFile, `${copyDb}-wal`, maxCopyBytes - copiedDb);
    } catch (error) {
      if (error?.code === "TOO_LARGE") {
        return { failed: true, diagnostic: { source: "agy", file_hash: fileHash, reason: "oversized_database", count: 1 } };
      }
      throw error;
    }

    // Verify source files did not change mid-copy (half-written or concurrent write -> retry next pass).
    const infoAfter = await statRegular(file);
    if (!infoAfter || infoAfter.size !== infoBefore.size || Math.trunc(infoAfter.mtimeMs) !== mtime_ms || infoAfter.ino !== ino) {
      return null;
    }
    let walAfter = null;
    try {
      const w = await lstat(walFile);
      if (!w.isFile() || w.nlink !== 1) return null;
      walAfter = w;
    } catch (error) {
      if (error.code !== "ENOENT") return null;
    }
    if (
      Boolean(walAfter) !== Boolean(walBefore) ||
      (walAfter && (walAfter.size !== wal_size || Math.trunc(walAfter.mtimeMs) !== wal_mtime_ms || walAfter.ino !== walBefore.ino))
    ) {
      return null;
    }

    // Open the private throwaway copy so SQLite can recover -wal inside workDir without touching the source folder.
    const sourceChanged = () => ({
      failed: true,
      diagnostic: { source: "agy", file_hash: fileHash, reason: "legacy_source_changed", count: 1 },
    });
    let db = null;
    try {
      db = new DatabaseSync(copyDb);
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1000; PRAGMA query_only=ON");
      const check = db.prepare("PRAGMA quick_check(1)").get();
      if (check?.quick_check !== "ok") return sourceChanged();
      const columns = db.prepare("PRAGMA table_info(gen_metadata)").all();
      const idxColumn = columns.find((col) => col.name.toLowerCase() === "idx");
      const dataColumn = columns.find((col) => col.name.toLowerCase() === "data");
      if (!idxColumn || !dataColumn || !isSqliteIntType(idxColumn.type)) return sourceChanged();
      const invalidIdxRow = db.prepare(`SELECT 1 FROM gen_metadata WHERE typeof(idx) != 'integer' OR idx < 0 OR idx > ${MAX_SAFE} LIMIT 1`).get();
      if (invalidIdxRow) return sourceChanged();

      const timeFor = agyTimeReader(db, { decode: decodeProtobuf, timestamp: decodeAgyTimestamp, maxBlobBytes });
      // Legacy aggregates cannot be reconstructed safely from a partial replacement.
      // The offset is an idx, not a row count. Verify both ends of the imported range.
      const prevLastIdx = toSafeInt(previous?.ctx?.last_idx);
      const prevFirstIdx = toSafeInt(previous?.ctx?.first_idx);
      // A duplicate first index permanently freezes the only mutable legacy contribution.
      const duplicate = db.prepare(`SELECT idx FROM gen_metadata GROUP BY idx
        HAVING count(*) > 1 ORDER BY idx=? DESC LIMIT 1`).get(prevFirstIdx);
      if (duplicate) {
        const failure = sourceChanged();
        failure.diagnostic.lockFirst = duplicate.idx === prevFirstIdx;
        return failure;
      }
      if (prevLastIdx === null || previous?.offset !== prevLastIdx ||
          !db.prepare("SELECT 1 FROM gen_metadata WHERE idx=?").get(prevLastIdx)) return sourceChanged();
      let firstGeneration = previous.ctx.first_generation;
      let previousFirst = null;
      let updatedFirst = null;
      let firstHash = previous.ctx.first_hash;
      if (prevFirstIdx !== null && previous.ctx.first_hash) {
        const firstRow = db.prepare(`SELECT idx,
          CASE WHEN typeof(data)='blob' AND length(data)<=? THEN data END AS data,
          CASE WHEN typeof(data)='blob' THEN length(data) ELSE -1 END AS byte_len
          FROM gen_metadata WHERE idx=? LIMIT 1`).get(maxBlobBytes, prevFirstIdx);
        if (firstRow?.idx !== prevFirstIdx) return sourceChanged();
        firstHash = hashRowMarker(firstRow.data, firstRow.byte_len);
        if (!firstGeneration || !Object.hasOwn(firstGeneration, "requestRef") || firstHash !== previous.ctx.first_hash) {
          const parsed = parseAgyGeneration(firstRow.data, { sanitize, maxBlobBytes, timeFor, previous: firstGeneration?.row });
          if (firstHash !== previous.ctx.first_hash) {
            if (previous.ctx.first_locked || !parsed.requestRef || parsed.requestRef !== firstGeneration?.requestRef ||
                parsed.iso !== firstGeneration.iso) return sourceChanged();
            previousFirst = firstGeneration.row;
            updatedFirst = { firstRow, parsed };
          }
          firstGeneration = parsed.row ? { iso: parsed.iso, row: parsed.row, requestRef: parsed.requestRef } : null;
        }
      }

      const skippedRows = prevFirstIdx === null ? 0
        : db.prepare("SELECT count(*) AS n FROM gen_metadata WHERE idx < ?").get(prevFirstIdx).n;
      const fromIdx = prevLastIdx;
      const batchStmt = db.prepare(`SELECT CASE WHEN typeof(idx) = 'integer' AND idx >= 0 AND idx <= ${MAX_SAFE} THEN idx ELSE NULL END AS idx,
            CASE WHEN typeof(data) = 'blob' AND length(data) <= ? THEN data ELSE NULL END AS data,
            CASE WHEN typeof(data) = 'blob' THEN length(data) ELSE -1 END AS byte_len
            FROM gen_metadata WHERE idx > ? ORDER BY idx LIMIT ? OFFSET ?`);

      const loadDayTotal = store
        ? (day, agent) => {
            const dayKey = `${day}|${agent}`;
            if (dayTotalsCache) {
              if (!dayTotalsCache.has(dayKey)) {
                dayTotalsCache.set(dayKey, store.dayAgentTotal(day, agent));
              }
              return dayTotalsCache.get(dayKey);
            }
            return store.dayAgentTotal(day, agent);
          }
        : null;
      const existingSession = store ? store.sessionTotals(key) : null;
      const existingDayTotals = new Map();
      if (previousFirst) {
        const day = { ...loadDayTotal(previousFirst.day, "agy") };
        if (!existingSession || !validRowCounts(previousFirst)) return sourceChanged();
        for (const field of DAILY_SUM_FIELDS) day[field] -= previousFirst[field];
        for (const field of SESSION_SUM_FIELDS) existingSession[field] -= previousFirst[field];
        if (!validRowCounts(day) || !validSessionCounts(existingSession)) return sourceChanged();
        existingDayTotals.set(`${previousFirst.day}|agy`, day);
      }
      const aggregator = createAgyAggregator({ timeFor, sanitize, maxBlobBytes, loadDayTotal, existingSession, existingDayTotals });
      if (updatedFirst) {
        aggregator.add(updatedFirst.firstRow, updatedFirst.parsed);
        if (!aggregator.finish().session) return sourceChanged();
      }
      let offset = 0;
      for (;;) {
        let batchCount = 0;
        const iter = batchStmt.iterate(maxBlobBytes, fromIdx, rowBatchSize, offset);
        for (const entry of iter) {
          aggregator.add(entry);
          batchCount++;
        }
        if (batchCount === 0) break;
        offset += batchCount;
        if (batchCount < rowBatchSize) break;
      }

      const agg = aggregator.finish();
      if (agg.invalidIdx > 0) return sourceChanged();
      const nextLastIdx = Math.max(agg.lastIdx ?? prevLastIdx, prevLastIdx);
      const nextUnreadable = (previous.ctx.unreadable ?? 0) + agg.unreadable;
      const nextMissingUsage = (previous.ctx.missing_usage ?? 0) + agg.missingUsage;
      const nextUnsafeTotals = (previous.ctx.unsafe_totals ?? 0) + agg.unsafeTotals;
      const diagnostics = [];
      if (skippedRows > 0) diagnostics.push({ source: "agy", file_hash: fileHash, reason: "legacy_skipped_rows", count: skippedRows });
      if (agg.missingUsage > 0) diagnostics.push({ source: "agy", file_hash: fileHash, reason: "missing_usage", count: agg.missingUsage });
      if (agg.unreadable > 0) diagnostics.push({ source: "agy", file_hash: fileHash, reason: "unreadable_blob", count: agg.unreadable });
      if (agg.unsafeTotals > 0) diagnostics.push({ source: "agy", file_hash: fileHash, reason: "unsafe_totals", count: agg.unsafeTotals });
      return {
        size: infoBefore.size,
        mtime_ms,
        offset: nextLastIdx ?? -1,
        ctx: {
          ino,
          wal_size,
          wal_mtime_ms,
          last_idx: nextLastIdx,
          first_idx: prevFirstIdx,
          first_hash: firstHash,
          first_generation: firstGeneration,
          first_locked: previous.ctx.first_locked ?? 0,
          unreadable: nextUnreadable,
          missing_usage: nextMissingUsage,
          unsafe_totals: nextUnsafeTotals,
          missing_table: 0,
          unsupported_schema: 0,
        },
        previousFirst,
        rows: agg.rows,
        session: agg.session,
        generationKeys: agg.generationKeys,
        diagnostics,
      };
    } catch (error) {
      // SQLite reports truncated or non-database copies as SQLITE_CORRUPT or SQLITE_NOTADB.
      if (error.errcode === 11 || error.errcode === 26) return sourceChanged();
      return { failed: true, diagnostic: { source: "agy", file_hash: fileHash, reason: "unreadable_database", count: 1 } };
    } finally {
      try { db?.close(); } catch { /* ignore */ }
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}

export class TokenSourceImporter {
  constructor({
    store,
    root,
    hostRoot,
    codexDir = null,
    claudeDir = null,
    claudeWorktreesDir = null,
    agyDir = null,
    tmpDir = tmpdir(),
    onChange = () => {},
    intervalMs = SCAN_INTERVAL_MS,
    maxAgyCopyBytes = MAX_AGY_COPY_BYTES,
    maxAgyBlobBytes = MAX_AGY_BLOB_BYTES,
    agyRowBatchSize = AGY_ROW_BATCH_SIZE,
  }) {
    Object.assign(this, {
      store,
      root,
      hostRoot,
      codexDir,
      claudeDir,
      claudeWorktreesDir,
      agyDir,
      tmpDir,
      onChange,
      intervalMs,
      maxAgyCopyBytes: positiveInt(maxAgyCopyBytes, MAX_AGY_COPY_BYTES),
      maxAgyBlobBytes: positiveInt(maxAgyBlobBytes, MAX_AGY_BLOB_BYTES),
      agyRowBatchSize: positiveInt(agyRowBatchSize, AGY_ROW_BATCH_SIZE),
    });
    this.timer = null;
    this.running = null;
    this.stopped = false;
    this.error = null;
    this.unchecked = new Map();
    this.readNew = readNew;
  }

  start() {
    if (!this.agyDir && this.store.agyMounted === null) this.store.agyMounted = false;
    if (this.timer || this.stopped || (!this.agyDir && (!this.hostRoot || (!this.codexDir && !this.claudeDir && !this.claudeWorktreesDir)))) return Promise.resolve();
    this.timer = setInterval(() => void this.run(), this.intervalMs);
    this.timer.unref?.();
    return this.run();
  }

  async stop() {
    this.stopped = true;
    clearInterval(this.timer);
    await this.running;
  }

  run() {
    if (this.running || this.stopped) return this.running ?? Promise.resolve();
    const before = this.store.scanDays;
    this.running = this.scan().catch(() => {
      this.error = "Token source import failed; previous values are retained";
      return null;
    }).then((changed) => {
      if (changed !== null) this.error = null;
      const coverageChanged = ["codex", "claude", "agy"].some(agent => before[agent] !== this.store.scanDays[agent]);
      if ((changed || coverageChanged) && !this.stopped) this.onChange();
    })
      .finally(() => { this.running = null; });
    return this.running;
  }

  // A file listing alone cannot certify idle days. Publish only completed, readable passes.
  async scan() {
    const today = dayOf(new Date().toISOString());
    const scans = {};
    this.failedSources = new Set();
    try {
      const changed = await this.scanSources();
      if (this.stopped) return changed;
      if (this.codexDir && this.store.codexMounted) scans.codex = today;
      if (this.agyDir && this.store.agyMounted) scans.agy = today;
      if (this.claudeDir || this.claudeWorktreesDir) scans.claude = today;
      for (const agent of this.failedSources) scans[agent] = null;
      this.store.scanDays = scans;
      return changed;
    } catch (error) {
      this.store.scanDays = { claude: null };
      throw error;
    }
  }

  async scanSources() {
    let changed = false;
    const dayTotalsCache = new Map();
    if (this.codexDir) {
      const files = await listFiles(this.codexDir, 3, (name, level) => level === 3 && /^rollout-[\w.-]+\.jsonl$/.test(name), () => this.failedSources.add("codex"));
      const mounted = files.length > 0;
      if (this.store.codexMounted !== mounted) { this.store.codexMounted = mounted; this.store.cache = null; this.store.version++; changed = true; }
      changed = (await this.files("codex", this.codexDir, files, (text, ctx) => parseCodexChunk(text, ctx, this.hostRoot, { sanitize: this.store.sanitize }), () => "", dayTotalsCache)) || changed;
    }
    if (this.claudeDir || this.claudeWorktreesDir) changed = (await this.coverage()) || changed;
    if (this.claudeDir) {
      const files = await listFiles(this.claudeDir, 4, (name) => /^agent-[A-Za-z0-9]+\.jsonl$/.test(name), () => this.failedSources.add("claude"));
      const inSubagents = files.filter((file) => relative(this.claudeDir, file).split(sep).includes("subagents"));
      changed = (await this.files("claude", this.claudeDir, inSubagents, null, (path) => /agent-([A-Za-z0-9]+)\.jsonl$/.exec(path)[1], dayTotalsCache)) || changed;
    }
    if (this.claudeWorktreesDir) changed = (await this.worktreeTranscripts(dayTotalsCache)) || changed;
    if (this.agyDir) {
      changed = (await this.agyFiles(this.agyDir, dayTotalsCache)) || changed;
    } else if (this.store.agyMounted !== false) {
      this.store.agyMounted = false;
      this.store.cache = null;
      this.store.version++;
      changed = true;
    }
    return changed;
  }

  async agyFiles(dir, dayTotalsCache = new Map()) {
    let dirExists = true;
    try {
      const info = await lstat(dir);
      if (!info.isDirectory() || info.isSymbolicLink()) dirExists = false;
    } catch {
      dirExists = false;
    }
    const files = dirExists ? await listFiles(dir, 0, (name) => /^[A-Za-z0-9._-]+\.db$/.test(name), () => this.failedSources.add("agy")) : [];
    const mounted = dirExists && files.length > 0;
    let changed = false;
    if (this.store.agyMounted !== mounted) {
      this.store.agyMounted = mounted;
      this.store.cache = null;
      this.store.version++;
      changed = true;
    }
    for (const file of files) {
      if (this.stopped) break;
      const legacyKey = agyFileKey(relative(dir, file).split(sep).join("/"));
      const legacy = isLegacy(this.store.db, legacyKey);
      const key = legacy ? legacyKey : safeStorageKey(legacyKey, this.store.sanitize);
      // Restoring the original file can also restore its exact stat fingerprint.
      const held = legacy && Boolean(this.store.db.prepare("SELECT 1 FROM token_source_diagnostics WHERE path=? AND reason='legacy_source_changed'").get(key));
      const readDatabase = legacy ? readAgyDatabase : readGenerationDatabase;
      try {
        const previous = this.store.file(key);
        const result = await readDatabase(file, previous, this.tmpDir, key, {
          held,
          store: this.store,
          sanitize: this.store.sanitize,
          maxCopyBytes: this.maxAgyCopyBytes,
          maxBlobBytes: this.maxAgyBlobBytes,
          rowBatchSize: this.agyRowBatchSize,
          dayTotalsCache,
        });
        const ctx = result?.skipped ? previous.ctx : result?.ctx;
        if (!result || result.failed || ctx?.unreadable || ctx?.missing_table || ctx?.unsupported_schema) this.failedSources.add("agy");
        if (result?.imported) {
          // A generation update can change any day cached by an earlier legacy file.
          dayTotalsCache.clear();
          changed = true;
          continue;
        }
        if (!result || result.skipped) continue;
        if (result.failed) {
          changed = this.store.recordDiagnostic(key, result.diagnostic) || changed;
          continue;
        }
        this.store.apply(
          key,
          { size: result.size, mtime_ms: result.mtime_ms, offset: result.offset, ctx: result.ctx },
          result.rows,
          { session: result.session, diagnostics: result.diagnostics, generationKeys: result.generationKeys, dayTotalsCache,
            previousFirst: result.previousFirst },
        );
        changed = changed || held || result.rows.length > 0 || result.reset || result.diagnostics.length > 0;
      } catch { this.failedSources.add("agy"); /* locked, half-written or unreadable DB: retried next pass, the source counts as unknown */ }
    }
    return changed;
  }

  // Opt-in (#948): the Claude Code folder of the user's projects, of which only the transcript folders of THIS project's
  // worktrees (`<encoded checkout path>--cache-worktrees-<name>`) are read, and there only subagent usage.
  async worktreeTranscripts(dayTotalsCache = new Map()) {
    const prefix = `${this.hostRoot.replace(/[^A-Za-z0-9]/g, "-")}--cache-worktrees-`;
    let entries;
    try { entries = await readdir(this.claudeWorktreesDir, { withFileTypes: true }); } catch { this.failedSources.add("claude"); return false; }
    let changed = false;
    for (const entry of entries.sort((a, b) => (a.name < b.name ? -1 : 1))) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !entry.name.startsWith(prefix)) continue;
      const files = (await listFiles(join(this.claudeWorktreesDir, entry.name), 3, (name) => /^agent-[A-Za-z0-9]+\.jsonl$/.test(name), () => this.failedSources.add("claude")))
        .filter((file) => relative(this.claudeWorktreesDir, file).split(sep).includes("subagents"));
      changed = (await this.files("claude-worktree", this.claudeWorktreesDir, files, null, (path) => /agent-([A-Za-z0-9]+)\.jsonl$/.exec(path)[1], dayTotalsCache)) || changed;
    }
    return changed;
  }

  async files(source, base, files, codexParser, agentIdOf, dayTotalsCache = new Map()) {
    let changed = false;
    const seen = new Set();
    for (const file of files) {
      if (this.stopped) break;
      const key = safeStorageKey(`${source}:${relative(base, file).split(sep).join("/")}`, this.store.sanitize);
      seen.add(key);
      try {
        const info = await lstat(file);
        if (!info.isFile() || info.nlink !== 1) {
          this.failedSources.add(source === "codex" ? "codex" : "claude");
          continue;
        }
        const previous = this.store.file(key);
        const mtime_ms = Math.trunc(info.mtimeMs);
        if (previous && previous.size === info.size && previous.mtime_ms === mtime_ms) continue;
        // A shrunken file was replaced: its earlier contribution is dropped and the file read again from the start.
        const reset = Boolean(previous) && info.size < previous.offset;
        const from = previous && !reset ? previous : { offset: 0, ctx: {} };
        if (from.ctx.foreign) { this.store.apply(key, { size: info.size, mtime_ms, offset: info.size, ctx: from.ctx }, [], { reset, dayTotalsCache }); continue; }
        const agentId = agentIdOf(file);
        const parser = codexParser ?? ((text, ctx) => parseClaudeChunk(text, ctx, this.hostRoot, agentId, { sanitize: this.store.sanitize }));
        let ctx = from.ctx;
        if (source === "codex" && previous && !reset && ctx.total && !Object.hasOwn(ctx, "cached_total")) {
          // Pre-#2311 Codex contexts lack `cached_total`: replay [0, from.offset) once to recover the baseline (rows discarded);
          // a short replay is complete (trailing bytes hold no line), while a thrown error propagates to catch for the next pass.
          const replay = this.readNew(file, 0, from.offset, parser, {});
          ctx = { ...ctx, cached_total: replay.ctx.cached_total ?? count(ctx.total.cache_read) };
        }
        const result = this.readNew(file, from.offset, info.size, parser, ctx);
        this.store.apply(key, { size: info.size, mtime_ms, offset: result.offset, ctx: result.ctx }, result.rows, { reset, dayTotalsCache });
        changed = changed || result.rows.length > 0 || reset;
      } catch { this.failedSources.add(source === "codex" ? "codex" : "claude"); }
    }
    // A removed source file keeps its imported rows: the history is the record, the file is only its source.
    return changed;
  }

  // coverage records which subagents already have usage in an ai-log answer (agent_id plus a tokens block in the header).
  // An answer can get its tokens block after it was first seen: names without one are looked at again when their size or
  // modification time changes, so the transcript and the answer are never both counted.
  async coverage() {
    const base = realInside(this.root, "ai-log");
    if (!base) return false;
    const known = this.store.coveredNames();
    const logs = (await listLogs(base)).entries
      .filter((entry) => /^\d{8}-\d{6}-subagent-[\w.-]+\.md$/.test(entry.name) && !known.has(entry.name));
    const entries = [];
    for (const { name, path } of logs) {
      try {
        const info = await lstat(join(base, path));
        if (!info.isFile()) continue;
        const stamp = `${info.size}:${Math.trunc(info.mtimeMs)}`;
        if (this.unchecked.get(name) === stamp) continue;
        const head = await readHead(join(base, path), 8192, info.size);
        const id = /^agent_id:\s*"?([A-Za-z0-9]+)"?\s*$/m.exec(head)?.[1] ?? null;
        const tokens = /^tokens:\s*$[\s\S]*?^\s+(input|output|cache_read|cache_creation|total):\s*\d+/m.test(head);
        if (id && tokens) { entries.push([name, id]); this.unchecked.delete(name); } else this.unchecked.set(name, stamp);
      } catch { /* retried next pass */ }
    }
    this.store.cover(entries);
    return entries.length > 0;
  }
}

// parseAgyRecord extracts usage counters (1.4.1 uncached input, 1.4.2 cached input, 1.4.3 output, raw extra
// counters 1.4.6/1.4.9/1.4.10), timestamp/day (Europe/Berlin), model and opaque
// deduplication keys from one gen_metadata.data protobuf blob (#2298). Never throws; malformed/truncated blobs return
// { ok: false, reason: "unreadable" } and blobs missing usage return { ok: true, row: null, reason: "missing_usage" }.
export function parseAgyRecord(blob, { sanitize = storageSafe, maxBlobBytes = MAX_AGY_BLOB_BYTES, timeFor } = {}) {
  if (!(blob instanceof Uint8Array) || blob.byteLength > maxBlobBytes) return { ok: false, reason: "unreadable" };
  const root = decodeProtobuf(blob);
  if (!root) return { ok: false, reason: "unreadable" };
  const outerEntries = root.get(1);
  if (!outerEntries?.length) return { ok: true, row: null, reason: "missing_usage" };
  const outerEntry = outerEntries.at(-1);
  if (outerEntry.wireType !== 2) return { ok: false, reason: "unreadable" };
  const outer = decodeProtobuf(outerEntry.value);
  if (!outer) return { ok: false, reason: "unreadable" };

  const usageEntries = outer.get(4);
  if (!usageEntries?.length) return { ok: true, row: null, reason: "missing_usage" };
  const usageEntry = usageEntries.at(-1);
  if (usageEntry.wireType !== 2) return { ok: false, reason: "unreadable" };
  const usage = decodeProtobuf(usageEntry.value);
  if (!usage) return { ok: false, reason: "unreadable" };

  const labels = agyLabels(outer, sanitize);
  const createdAt = decodeAgyTimestamp(usage.get(7)?.at(-1)?.value) ?? timeFor?.(labels?.lastStep ?? null);
  if (!labels) return { ok: false, reason: "unreadable" };
  const { model, rawRequestId, rawCascadeId, rawStep, lastStep } = labels;

  const readCounter = (field) => {
    const entries = usage.get(field);
    if (!entries?.length) return { present: false, value: null, ok: true };
    const entry = entries.at(-1);
    if (entry.wireType !== 0 || entry.value > MAX_SAFE_BIG) return { present: true, value: 0, ok: false };
    return { present: true, value: Number(entry.value), ok: true };
  };

  const f1 = readCounter(1);
  const f2 = readCounter(2);
  const f3 = readCounter(3);
  const f6 = readCounter(6);
  const f9 = readCounter(9);
  const f10 = readCounter(10);
  const counters = [f1, f2, f3, f6, f9, f10];
  if (counters.some((c) => !c.ok)) return { ok: false, reason: "invalid_counter" };
  if (counters.every((c) => !c.present)) {
    return { ok: true, row: null, reason: "missing_usage" };
  }
  const countedValue = safeAdd(f1.value ?? 0, f3.value ?? 0);
  if (countedValue === null || safeAdd(countedValue, f2.value ?? 0) === null) {
    return { ok: false, reason: "invalid_counter" };
  }

  if (!createdAt) return { ok: true, row: null, reason: "missing_identity" };
  const requestRef = agyGenerationKeys({ request_id: rawRequestId })[0] ?? null;
  const trajectoryRef = labels.trajectoryId && lastStep !== null
    ? opaqueGenKey("trajectory_step", `${labels.trajectoryId}:${lastStep}`) : null;
  const stepRef = agyGenerationKeys({ cascade_id: rawCascadeId, step: lastStep ?? rawStep })[0] ?? null;
  const iso = createdAt;
  const day = dayOf(iso);
  return {
    ok: true, iso, requestRef, stepRef, trajectoryRef,
    generationKeys: [requestRef, stepRef].filter(Boolean),
    row: {
      day,
      agent: "agy",
      model,
      worktree: "",
      agent_id: "",
      input: f1.value,
      output: f3.value,
      cache_read: f2.value,
      cache_read_reported: f2.present ? 1 : 0,
      cache_read_daily: f2.value,
      cache_creation: 0,
      reasoning: 0,
      counted: countedValue,
      messages: 1,
      agy_f6: f6.value,
      agy_f9: f9.value,
      agy_f10: f10.value,
    },
  };
}

async function readGenerationDatabase(
  file,
  previous,
  tmpBase,
  key,
  {
    store = null,
    sanitize = storageSafe,
    maxCopyBytes = MAX_AGY_COPY_BYTES,
    maxBlobBytes = MAX_AGY_BLOB_BYTES,
    rowBatchSize = AGY_ROW_BATCH_SIZE,
  } = {},
) {
  const fileHash = safeStorageKey(hashFileKey(key), sanitize);
  const infoBefore = await statRegular(file);
  if (!infoBefore) return null;
  const walFile = `${file}-wal`;
  let walBefore = null;
  try {
    const w = await lstat(walFile);
    if (!w.isFile() || w.nlink !== 1) return null;
    walBefore = w;
  } catch (error) {
    if (error.code !== "ENOENT") return null;
  }
  const mtime_ms = Math.trunc(infoBefore.mtimeMs);
  const wal_size = walBefore ? walBefore.size : 0;
  const wal_mtime_ms = walBefore ? Math.trunc(walBefore.mtimeMs) : 0;
  const ino = infoBefore.ino;
  const fingerprint = { stable_keys: 2, step_times: true, ino, wal_size, wal_mtime_ms, modified: infoBefore.mtimeMs, wal_modified: walBefore?.mtimeMs ?? 0 };
  if (
    previous?.ctx.generations && previous.ctx.step_times && previous.ctx.stable_keys === 2 &&
    previous.ctx.modified === infoBefore.mtimeMs &&
    previous.ctx.wal_modified === (walBefore?.mtimeMs ?? 0) &&
    previous.size === infoBefore.size &&
    previous.mtime_ms === mtime_ms &&
    previous.ctx.ino === ino &&
    (previous.ctx.wal_size ?? 0) === wal_size &&
    (previous.ctx.wal_mtime_ms ?? 0) === wal_mtime_ms
  ) {
    return { skipped: true };
  }
  if (infoBefore.size + wal_size > maxCopyBytes) {
    return { failed: true, diagnostic: { source: "agy", file_hash: fileHash, reason: "oversized_database", count: 1 } };
  }

  await mkdir(tmpBase, { recursive: true, mode: 0o700 });
  const workDir = await mkdtemp(join(tmpBase, "agy-"));
  try {
    const copyDb = join(workDir, "conv.db");
    try {
      const copiedDb = await copyRegularFile(file, copyDb, maxCopyBytes);
      if (walBefore) await copyRegularFile(walFile, `${copyDb}-wal`, maxCopyBytes - copiedDb);
    } catch (error) {
      if (error?.code === "TOO_LARGE") {
        return { failed: true, diagnostic: { source: "agy", file_hash: fileHash, reason: "oversized_database", count: 1 } };
      }
      throw error;
    }

    // Verify source files did not change mid-copy (half-written or concurrent write -> retry next pass).
    const infoAfter = await statRegular(file);
    if (!infoAfter || infoAfter.size !== infoBefore.size || Math.trunc(infoAfter.mtimeMs) !== mtime_ms || infoAfter.ino !== ino) {
      return null;
    }
    let walAfter = null;
    try {
      const w = await lstat(walFile);
      if (!w.isFile() || w.nlink !== 1) return null;
      walAfter = w;
    } catch (error) {
      if (error.code !== "ENOENT") return null;
    }
    if (
      Boolean(walAfter) !== Boolean(walBefore) ||
      (walAfter && (walAfter.size !== wal_size || Math.trunc(walAfter.mtimeMs) !== wal_mtime_ms || walAfter.ino !== walBefore.ino))
    ) {
      return null;
    }

    // Open the private throwaway copy so SQLite can recover -wal inside workDir without touching the source folder.
    let db = null;
    try {
      db = new DatabaseSync(copyDb);
      db.exec("PRAGMA trusted_schema=OFF; PRAGMA busy_timeout=1000; PRAGMA query_only=ON");
      const check = db.prepare("PRAGMA quick_check(1)").get();
      if (check?.quick_check !== "ok") {
        return { failed: true, diagnostic: { source: "agy", file_hash: fileHash, reason: "unreadable_database", count: 1 } };
      }
      const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='gen_metadata'").get();
      if (!hasTable) {
        return {
          size: infoBefore.size,
          mtime_ms,
          offset: -1,
          ctx: { generations: true, ...fingerprint, last_idx: null, first_idx: null, first_hash: null, unreadable: 0, missing_usage: 0, unsafe_totals: 0, missing_table: 1, unsupported_schema: 0 },
          rows: [],
          session: null,
          generationKeys: [],
          diagnostics: [{ source: "agy", file_hash: fileHash, reason: "missing_gen_metadata_table", count: 1 }],
        };
      }

      const unsupportedSchemaResult = () => ({
        size: infoBefore.size,
        mtime_ms,
        offset: -1,
        ctx: { generations: true, ...fingerprint, last_idx: null, first_idx: null, first_hash: null, unreadable: 0, missing_usage: 0, unsafe_totals: 0, missing_table: 0, unsupported_schema: 1 },
        rows: [],
        session: null,
        generationKeys: [],
        diagnostics: [{ source: "agy", file_hash: fileHash, reason: "unsupported_schema", count: 1 }],
      });

      const columns = db.prepare("PRAGMA table_info(gen_metadata)").all();
      const idxColumn = columns.find((col) => typeof col.name === "string" && col.name.toLowerCase() === "idx");
      const dataColumn = columns.find((col) => typeof col.name === "string" && col.name.toLowerCase() === "data");
      if (!idxColumn || !dataColumn || !isSqliteIntType(idxColumn.type)) {
        return unsupportedSchemaResult();
      }
      const invalidIdxRow = db.prepare(`SELECT 1 FROM gen_metadata WHERE typeof(idx) != 'integer' OR idx < 0 OR idx > ${MAX_SAFE} LIMIT 1`).get();
      if (invalidIdxRow) {
        return unsupportedSchemaResult();
      }

      const records = () => agyRecords(db, {
        maxBlobBytes, rowBatchSize, decode: decodeProtobuf, timestamp: decodeAgyTimestamp,
        indexRefFor: idx => opaqueGenKey("rowid", String(idx)),
        parse: (data, timeFor) => parseAgyRecord(data, { sanitize, maxBlobBytes, timeFor }),
      });
      importGenerations(store, key, { size: infoBefore.size, mtime_ms, ctx: fingerprint },
        records, fileHash, safeStorageKey(sessionIdOf(key), sanitize));
      return { imported: true };
    } catch {
      return { failed: true, diagnostic: { source: "agy", file_hash: fileHash, reason: "unreadable_database", count: 1 } };
    } finally {
      try { db?.close(); } catch { /* ignore */ }
    }
  } finally {
    await rm(workDir, { recursive: true, force: true });
  }
}
