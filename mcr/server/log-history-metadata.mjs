// Metadata-only compatibility parser for historical ai-log heads.
// Input is bounded by the caller; message bodies are never returned or hashed here.
import { createHash } from "node:crypto";
import { parseAiLogHead } from "./adapters/ailog.mjs";

const MAX_HEAD_BYTES = 8192;
const MAX_LINE_BYTES = 1024;
const PARTY = /^([A-Za-z0-9_.-]{1,80})(?:\s+\(([A-Za-z0-9_.:+/-]{1,100}|unknown)\))?$/;
const HEADER = /^# (.*?) · (.+?) → (.+)$/;
const STAMP = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})(?::(\d{2}))?(?: (CEST|CET))?$/;
const EVENT_FIELDS = [
  "id", "file", "time", "time_known", "sender", "recipient", "model", "event", "session", "turn", "seq", "issue",
  "role", "thread", "pr", "head_sha", "verdict", "reviewed_at", "agent_id", "tool_use_id", "tokens",
];
const STRING_FIELDS = ["id", "file", "time", "sender", "recipient", "model", "event", "session", "role", "thread", "head_sha", "verdict", "reviewed_at", "agent_id", "tool_use_id"];
const INTEGER_FIELDS = ["turn", "seq", "issue", "pr"];
const TOKEN_FIELDS = ["input", "output", "cache_read", "cache_creation", "cached_input", "reasoning_output", "total"];

const skip = (reason, legacy = false) => ({ kind: "skip", reason, legacy });
const safeString = (value, max = 512) => value === null || value === undefined || (typeof value === "string" && value.length <= max);

function checkedTime(value) {
  const match = STAMP.exec(value);
  if (!match || !match[7]) return null;
  const [, year, month, day, hour, minute, second = "00", zone] = match;
  const calendar = new Date(Date.UTC(Number(year), Number(month) - 1, Number(day), Number(hour), Number(minute), Number(second)));
  if (calendar.getUTCFullYear() !== Number(year) || calendar.getUTCMonth() !== Number(month) - 1 || calendar.getUTCDate() !== Number(day)
      || calendar.getUTCHours() !== Number(hour) || calendar.getUTCMinutes() !== Number(minute) || calendar.getUTCSeconds() !== Number(second)) return null;
  const iso = `${year}-${month}-${day}T${hour}:${minute}:${second}${zone === "CEST" ? "+02:00" : "+01:00"}`;
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.valueOf())) return null;
  return iso;
}

function stableJson(value) {
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  if (value && typeof value === "object") {
    return `{${Object.keys(value).sort().map((key) => `${JSON.stringify(key)}:${stableJson(value[key])}`).join(",")}}`;
  }
  return JSON.stringify(value ?? null);
}

function legacyHeader(line) {
  const match = HEADER.exec(line);
  if (!match) return null;
  const [, when, senderRaw, recipientRaw] = match;
  const sender = PARTY.exec(senderRaw.trim());
  const recipient = PARTY.exec(recipientRaw.trim());
  if (!sender || !recipient) return { malformed: true };
  const time = checkedTime(when.trim());
  if (!time) return { invalidTime: true };
  return {
    when: when.trim().replace(/\s+/g, " "),
    time,
    sender: sender[1],
    recipient: recipient[1],
    model: (sender[2] && sender[2] !== "unknown" ? sender[2] : null) || (recipient[2] && recipient[2] !== "unknown" ? recipient[2] : null),
  };
}

function eventAllowlist(event) {
  const output = {};
  for (const key of EVENT_FIELDS) output[key] = event[key] ?? null;
  output.time_known = event.time_known === true;
  if (output.tokens && typeof output.tokens === "object" && !Array.isArray(output.tokens)) {
    const tokens = {};
    for (const key of TOKEN_FIELDS) if (Number.isInteger(output.tokens[key])) tokens[key] = output.tokens[key];
    output.tokens = Object.keys(tokens).length ? tokens : null;
  } else output.tokens = null;
  return output;
}

function validMetadata(event) {
  return STRING_FIELDS.every((key) => safeString(event[key]))
    && INTEGER_FIELDS.every((key) => event[key] === null || (Number.isSafeInteger(event[key]) && event[key] >= 0))
    && typeof event.time_known === "boolean"
    && (event.model === null || event.model.length <= 100)
    && event.file.length <= 512
    && !event.file.startsWith("/")
    && !event.file.split(/[\\/]/).includes("..")
    && (event.tokens === null || (typeof event.tokens === "object" && !Array.isArray(event.tokens)
      && Object.values(event.tokens).every((value) => Number.isSafeInteger(value) && value >= 0)));
}

function validGeneration(generation) {
  if (!generation) return true;
  return typeof generation === "object"
    && safeString(generation.request_id)
    && safeString(generation.cascade_id)
    && (generation.step === null || generation.step === undefined || (Number.isSafeInteger(generation.step) && generation.step >= 0));
}

// The live reader deliberately keeps its historical normalization behavior. For history import,
// validate just numeric contract fields in the bounded YAML subset before accepting that result.
function numericYamlIsSafe(text) {
  const lines = text.split(/\r?\n/);
  const opener = lines.findIndex((line, index) => index > 0 && line.trim() === "```yaml");
  if (opener < 0) return true;
  let nested = null;
  const numericKeys = new Set(["issue", "pr", "seq", "turn", "step", "last_step_index", ...TOKEN_FIELDS]);
  const validNumberOrNull = (value) => {
    const trimmed = value.trim();
    if (trimmed === "" || trimmed === "null" || trimmed === "~") return true;
    if (!/^\d+$/.test(trimmed)) return false;
    const number = Number(trimmed);
    return Number.isSafeInteger(number) && number >= 0;
  };
  for (let index = opener + 1; index < lines.length && lines[index].trim() !== "```"; index++) {
    const line = lines[index];
    if (!line.trim() || line.trimStart().startsWith("#")) continue;
    const top = /^( *)([A-Za-z_][\w-]*):(?:[ ]+(.*))?$/.exec(line);
    if (!top) continue; // The existing bounded YAML parser supplies the malformed-header result.
    const [, indent, key, raw = ""] = top;
    if (indent.length > 0) {
      if (nested === "tokens" && TOKEN_FIELDS.includes(key) && !validNumberOrNull(raw)) return false;
      continue;
    }
    nested = raw.trim() === "" && key === "tokens" ? "tokens" : null;
    if (numericKeys.has(key) && key !== "input" && key !== "output" && key !== "cache_read" && key !== "cache_creation"
        && key !== "cached_input" && key !== "reasoning_output" && key !== "total" && !validNumberOrNull(raw)) return false;
    if (key === "tokens" && raw.trim() !== "" && raw.trim() !== "null" && raw.trim() !== "~") return false;
  }
  return true;
}

/**
 * Parse a bounded historical log head into metadata only.
 * @returns {{kind:"event", event: object, legacy:boolean, supersedes:string|null}|{kind:"skip", reason:string, legacy:boolean}}
 */
export function readHistoryMetadata(text, complete, file) {
  if (typeof text !== "string" || typeof complete !== "boolean" || typeof file !== "string") return skip("unsafe_metadata");
  if (Buffer.byteLength(text, "utf8") > MAX_HEAD_BYTES || Buffer.byteLength(file, "utf8") > 512 || file.includes("\0")) return skip("oversized_header");
  const firstLine = text.split(/\r?\n/, 1)[0];
  if (Buffer.byteLength(firstLine, "utf8") > MAX_LINE_BYTES) return skip("oversized_header");

  let parsed;
  try {
    parsed = parseAiLogHead(text, complete, file);
  } catch {
    return skip("malformed_header");
  }
  if (parsed.kind === "truncated") return skip("oversized_header");
  if (parsed.kind === "event") {
    if (!parsed.event.time) return skip("invalid_time");
    const structuredHeader = HEADER.exec(firstLine);
    if (!structuredHeader) return skip("malformed_header");
    if (!checkedTime(structuredHeader[1].trim())) return skip("invalid_time");
    if (!numericYamlIsSafe(text)) return skip("unsafe_metadata");
    const event = eventAllowlist(parsed.event);
    if (!validMetadata(event) || !validGeneration(parsed.generation)) return skip("unsafe_metadata");
    return { kind: "event", event, legacy: false, supersedes: parsed.supersedes ?? null, generation: parsed.generation ?? null };
  }

  const header = legacyHeader(firstLine);
  if (!header) {
    return skip(firstLine.startsWith("# ") && firstLine.includes(" → ") ? "unsupported_legacy" : "malformed_header", true);
  }
  if (header.malformed) return skip("malformed_header", true);
  if (header.invalidTime) return skip("invalid_time", true);
  const eventType = header.sender === "adam" ? "prompt" : header.recipient === "adam" ? "answer" : "legacy-message";
  const event = {
    id: null,
    file,
    time: header.time,
    time_known: true,
    sender: header.sender,
    recipient: header.recipient,
    model: header.model,
    event: eventType,
    session: null,
    turn: null,
    seq: null,
    issue: null,
    role: null,
    thread: null,
    pr: null,
    head_sha: null,
    verdict: null,
    reviewed_at: null,
    agent_id: null,
    tool_use_id: null,
    tokens: null,
  };
  const identity = { time: event.time, sender: event.sender, recipient: event.recipient, model: event.model, event: event.event };
  event.id = createHash("sha256").update(stableJson(identity)).digest("hex").slice(0, 24);
  if (!validMetadata(event)) return skip("unsafe_metadata", true);
  return { kind: "event", event, legacy: true, supersedes: null, generation: null };
}
