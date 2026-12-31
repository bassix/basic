// Reader for ai-log/*.md (Q-AILOG): reads only the header line and the first YAML block, never the body (R-51-06).
// Result: events with a stable ID (never from the file name), quality counters and a change signature.
import { lstat } from "node:fs/promises";
import { createHash } from "node:crypto";
import { basename, isAbsolute, join } from "node:path";
import { sourceError } from "../errors.mjs";
import { findLog, listLogs } from "../log-directory.mjs";
import { readHead, realInside } from "./files.mjs";

const OFFSETS = { CEST: "+02:00", CET: "+01:00" };
const TOKEN_KEYS = ["input", "output", "cache_read", "cache_creation", "cached_input", "reasoning_output", "total"];
const MAX_ARRAY_ITEMS = 128;
const IO_BATCH_SIZE = 16;

class YamlError extends Error {}

const sha256 = (text) => createHash("sha256").update(text).digest("hex");
const str = (value) => (value === null || value === undefined ? null : String(value));
const int = (value) => (Number.isInteger(value) ? value : null);

// YAML subset: null, boolean, integer, quoted/plain text and bounded JSON arrays of strings from the log wrappers.
function parseScalar(raw) {
  const text = raw.trim();
  if (text === "" || text === "null" || text === "~") return null;
  if (text === "true") return true;
  if (text === "false") return false;
  if (/^-?\d+$/.test(text)) return Number(text);
  if (text.startsWith("[")) {
    let value;
    try {
      value = JSON.parse(text);
    } catch {
      throw new YamlError("Invalid array");
    }
    if (!Array.isArray(value) || value.length > MAX_ARRAY_ITEMS || value.some((item) => typeof item !== "string")) {
      throw new YamlError("Unsupported array");
    }
    return value;
  }
  if (text.startsWith('"')) {
    try {
      const value = JSON.parse(text);
      if (typeof value === "string") return value;
    } catch {
      // falls through to the error below
    }
    throw new YamlError("Invalid string");
  }
  if (text.startsWith("'")) {
    if (text.length < 2 || !text.endsWith("'")) throw new YamlError("Invalid string");
    return text.slice(1, -1).replaceAll("''", "'");
  }
  if (/^[[{|>&*!]/.test(text)) throw new YamlError("Construct not supported");
  return text;
}

// Subset: `key: value` and one level `  key: value` under a key without a value.
function parseYaml(lines) {
  const result = {};
  let nested = null;
  for (const line of lines) {
    if (line.trim() === "" || line.trimStart().startsWith("#")) continue;
    if (line.includes("\t")) throw new YamlError("Tabulator");
    const indented = /^ +\S/.test(line);
    const match = /^( *)([A-Za-z_][\w-]*):(?:[ ]+(.*))?$/.exec(line);
    if (!match) throw new YamlError("Invalid line");
    const [, , key, rest = ""] = match;
    if (indented) {
      if (!nested) throw new YamlError("Indentation without parent key");
      const value = parseScalar(rest);
      nested[key] = value;
      continue;
    }
    const value = parseScalar(rest);
    if (value === null && rest.trim() === "") {
      nested = {};
      result[key] = nested;
    } else {
      nested = null;
      result[key] = value;
    }
  }
  // Keys without a value and without sub-entries are null
  for (const [key, value] of Object.entries(result)) {
    if (value && typeof value === "object" && Object.keys(value).length === 0) result[key] = null;
  }
  return result;
}

function splitParty(text) {
  const match = /^(\S+)(?:\s+\((.*)\))?$/.exec(text.trim());
  if (!match) throw new YamlError("Invalid header line");
  const model = match[2] === undefined || match[2].trim() === "" || match[2].trim() === "unknown" ? null : match[2].trim();
  return { name: match[1], model };
}

// `# 2026-10-24 22:01:56 CEST · codex → claude-code (model)`; time is known only with CEST/CET.
function parseHeader(line) {
  if (!line.startsWith("# ")) throw new YamlError("Header line missing");
  const dot = line.indexOf(" · ");
  const arrow = line.indexOf(" → ", dot + 3);
  if (dot < 0 || arrow < 0) throw new YamlError("Invalid header line");
  const when = line.slice(2, dot).trim();
  const sender = splitParty(line.slice(dot + 3, arrow));
  const recipient = splitParty(line.slice(arrow + 3));
  let time = null;
  const stamp = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))? (CEST|CET)$/.exec(when);
  if (stamp) {
    const [, y, mo, d, h, mi, s = "00", zone] = stamp;
    const iso = `${y}-${mo}-${d}T${h}:${mi}:${s}${OFFSETS[zone]}`;
    if (!Number.isNaN(Date.parse(iso))) time = iso;
  }
  return { when: when.replace(/\s+/g, " "), time, sender: sender.name, recipient: recipient.name, model: sender.model ?? recipient.model };
}

function tokensOf(value) {
  if (!value || typeof value !== "object") return null;
  const tokens = {};
  for (const key of TOKEN_KEYS) {
    if (Number.isInteger(value[key])) tokens[key] = value[key];
  }
  return Object.keys(tokens).length > 0 ? tokens : null;
}

// stableJson sorts keys so the same header yields the same hash regardless of field order.
function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`)
      .join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

// Event ID: hash of the complete normalized header (header line and all YAML fields), never of the file name.
// Renaming and re-reading yield the same ID, different messages of the same session yield different ones.
function eventId(header, yaml) {
  return sha256(stableJson({ when: header.when, sender: header.sender, recipient: header.recipient, model: header.model, yaml })).slice(0, 24);
}

// Identity key: the same key with a differing header is an ambiguity, not a duplicate.
// Exactly the six fields from R-51-06; additional fields would hide real ambiguities (review #14, round 4).
const identityKey = (e) => JSON.stringify([e.sender, e.recipient, e.session, e.turn, e.event, e.seq]);

// Returns { kind: "legacy" | "truncated" } or { kind: "event", event, supersedes }; throws YamlError on errors.
export function parseAiLogHead(text, complete, relFile) {
  const lines = text.split(/\r?\n/);
  let at = 1;
  while (at < lines.length && lines[at].trim() === "") at++;
  if (at >= lines.length || lines[at].trim() !== "```yaml") return { kind: "legacy" };
  const header = parseHeader(lines[0]);
  const body = [];
  let closed = false;
  for (let i = at + 1; i < lines.length; i++) {
    if (lines[i].trim() === "```") {
      closed = true;
      break;
    }
    body.push(lines[i]);
  }
  if (!closed) {
    if (complete) throw new YamlError("YAML block not closed");
    return { kind: "truncated" };
  }
  const y = parseYaml(body);
  const event = {
    id: null,
    file: relFile,
    time: header.time,
    time_known: header.time !== null,
    sender: header.sender,
    recipient: header.recipient,
    model: header.model ?? str(y.model),
    event: str(y.event),
    session: str(y.session),
    answers: typeof y.answers === "string" && /^[\w.-]{1,250}\.md$/.test(y.answers) ? y.answers : null,
    parent_request: typeof y.parent_request === "string" && /^[\w.-]{1,250}\.md$/.test(y.parent_request) ? y.parent_request : null,
    parent_session: typeof y.parent_session === "string" && /^[\w.-]{1,160}$/.test(y.parent_session) ? y.parent_session : null,
    child_thread: typeof y.child_thread === "string" && /^[\w.-]{1,160}$/.test(y.child_thread) ? y.child_thread : null,
    turn: int(y.turn),
    seq: int(y.seq),
    issue: int(y.issue),
    role: str(y.role),
    thread: str(y.thread),
    pr: int(y.pr),
    head_sha: str(y.head_sha),
    verdict: str(y.verdict),
    reviewed_at: str(y.reviewed_at),
    agent_id: str(y.agent_id),
    tool_use_id: str(y.tool_use_id),
    tokens: tokensOf(y.tokens),
  };
  event.id = eventId(header, y);
  const generation = {
    request_id: str(y.request_id),
    cascade_id: str(y.cascade_id),
    step: int(y.step ?? y.last_step_index),
  };
  return { kind: "event", event, supersedes: str(y.supersedes_hook_entry), generation };
}


const copyEvent = (event) => ({ ...event, tokens: event.tokens ? { ...event.tokens } : event.tokens });

export async function readAiLog({ root, dir = "ai-log", maxFiles = 5000, maxHeadBytes = 8192, heads = null }) {
  if (typeof root !== "string" || !isAbsolute(root)) throw sourceError("INVALID", "ai-log unreadable: invalid root path");
  if (!/^[\w.-]+$/.test(dir) || dir === "." || dir === "..") throw sourceError("INVALID", "ai-log unreadable: invalid directory");
  // Real path within the real project root, even if ai-log itself is a symlink (review #14).
  let base;
  try {
    base = realInside(root, dir);
  } catch (error) {
    throw sourceError(error.code ?? "READ", `ai-log unreadable: ${error.code ?? "error"}`);
  }
  if (base === null) throw sourceError("ENOENT", "ai-log unreadable: ENOENT");

  let listed;
  let selected;
  const paths = new Map();
  const stats = new Map();
  const look = async ({ name, path }) => {
    let file = join(base, path);
    try {
      stats.set(name, await lstat(file));
    } catch (error) {
      // Moved into its day folder since the listing.
      file = error.code === "ENOENT" ? await findLog(base, name) : null;
      if (!file) throw error;
      stats.set(name, await lstat(file));
    }
    paths.set(name, file);
  };
  try {
    listed = await listLogs(base, { newest: maxFiles });
    selected = listed.entries.slice().reverse();
    for (let start = 0; start < selected.length; start += IO_BATCH_SIZE) {
      await Promise.all(selected.slice(start, start + IO_BATCH_SIZE).map(look));
    }
  } catch (error) {
    throw sourceError(error?.code ?? "READ", `ai-log unreadable: ${error?.code ?? "error"}`);
  }

  const considered = listed.entries.map((entry) => entry.name);
  const quality = {
    files: considered.length,
    legacy: 0,
    malformed: 0,
    unreadable: 0,
    truncated: 0,
    truncated_files: listed.total - considered.length,
    duplicates: 0,
    superseded: 0,
    unresolved_supersedes: 0,
    ambiguous: 0,
    unknown_time: 0,
  };
  const signature = sha256(
    considered
      .map((name) => `${name}:${stats.get(name).size}:${stats.get(name).mtimeMs}`)
      .join("\n"),
  );

  const found = new Map();
  const supersedes = [];
  for (let start = 0; start < considered.length; start += IO_BATCH_SIZE) {
    const batch = considered.slice(start, start + IO_BATCH_SIZE);
    const results = await Promise.all(batch.map(async (name) => {
      const info = stats.get(name);
      const stamp = `${info.size}:${info.mtimeMs}`;
      const cached = heads?.get(name);
      if (cached && cached.stamp === stamp) return { parsed: cached.parsed };
      try {
        const text = await readHead(paths.get(name), maxHeadBytes, info.size);
        const parsed = parseAiLogHead(text, info.size <= maxHeadBytes, `${dir}/${name}`);
        if (heads) heads.set(name, { stamp, parsed });
        return { parsed };
      } catch (error) {
        heads?.delete(name);
        if (error?.code && error.code !== "ENOENT") return { unreadable: true };
        return { malformed: true };
      }
    }));
    for (const { parsed, unreadable } of results) {
      if (!parsed) {
        if (unreadable) quality.unreadable++;
        else quality.malformed++;
        continue;
      }
      if (parsed.kind === "legacy") quality.legacy++;
      else if (parsed.kind === "truncated") quality.truncated++;
      else {
        if (parsed.supersedes) supersedes.push({ value: basename(parsed.supersedes), id: parsed.event.id });
        if (found.has(parsed.event.id)) quality.duplicates++;
        else found.set(parsed.event.id, copyEvent(parsed.event));
      }
    }
  }
  if (heads) {
    const keep = new Set(considered);
    for (const name of heads.keys()) {
      if (!keep.has(name)) heads.delete(name);
    }
  }

  // Replaced hook entries do not count (by file name with/without .md, or ID); the wrapper entry takes precedence.
  for (const { value, id } of supersedes) {
    let resolved = false;
    for (const [key, event] of found) {
      if (key === id) continue;
      const file = basename(event.file);
      if (file === value || file === `${value}.md` || key === value) {
        found.delete(key);
        quality.superseded++;
        resolved = true;
      }
    }
    if (!resolved) quality.unresolved_supersedes++;
  }

  const identities = new Map();
  for (const event of found.values()) {
    if (event.session === null) continue;
    const key = identityKey(event);
    identities.set(key, (identities.get(key) ?? 0) + 1);
  }
  quality.ambiguous = [...identities.values()].filter((count) => count > 1).reduce((sum, count) => sum + count, 0);

  const events = [...found.values()].sort((a, b) => {
    if (a.time_known !== b.time_known) return a.time_known ? -1 : 1;
    if (a.time_known && a.time !== b.time) return Date.parse(a.time) - Date.parse(b.time);
    return a.file < b.file ? -1 : a.file > b.file ? 1 : 0;
  });
  quality.unknown_time = events.filter((event) => !event.time_known).length;
  return { events, quality, signature };
}

// Adapter for collection: truncated headers and unreadable files make the source `partial`; the file limit and quality findings become notes.
// In addition (AK-51-08): entries removed since the last fetch (rotation) and a long-unchanged state.
export const QUIET_AFTER_MS = 30 * 60 * 1000;

export function createAilogAdapter({ root, maxFiles, maxHeadBytes, clock = () => new Date() }) {
  const heads = new Map();
  let previousIds = null;
  let lastSignature = null;
  let lastChangeAt = null;
  let removedNote = 0;
  return {
    id: "ailog",
    async run() {
      const result = await readAiLog({ root, maxFiles, maxHeadBytes, heads });
      const q = result.quality;
      const now = clock();
      const notes = [];
      if (q.truncated_files > 0) notes.push(`File limit: ${q.truncated_files} older files not read`);
      if (q.truncated > 0) notes.push(`${q.truncated} headers larger than the read limit`);
      if (q.unreadable > 0) notes.push(`${q.unreadable} files could not be read`);
      if (q.malformed > 0) notes.push(`${q.malformed} malformed headers`);
      if (q.ambiguous > 0) notes.push(`${q.ambiguous} entries with an ambiguous key`);
      if (q.unresolved_supersedes > 0) notes.push(`${q.unresolved_supersedes} supersede references without a target`);
      if (q.unknown_time > 0) notes.push(`${q.unknown_time} entries without a time zone`);
      const ids = new Set(result.events.map((event) => event.id));
      const removed = previousIds ? [...previousIds].filter((id) => !ids.has(id)).length : 0;
      // Removed entries lower counters only with a note; it stays until the log changes again.
      if (result.signature !== lastSignature) {
        removedNote = removed;
        lastSignature = result.signature;
        lastChangeAt = now;
      }
      previousIds = ids;
      if (removedNote > 0) {
        result.quality.removed_since_last = removedNote;
        notes.push(`${removedNote} entries removed since the previous state (rotation or deletion)`);
      }
      if (lastChangeAt && now - lastChangeAt >= QUIET_AFTER_MS) notes.push(`no change in the log since ${lastChangeAt.toISOString()}`);
      return { data: result, partial: q.truncated > 0 || q.unreadable > 0, notes };
    },
  };
}
