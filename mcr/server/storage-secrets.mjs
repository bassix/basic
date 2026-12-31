// Defense in depth for collected data; the local QA reveal route never enters this path (#546).
import { redactKeyBlocks } from "./redact.mjs";
import { parseStorageJson } from "./storage-json.mjs";

export const isMaskableSecret = (value) => typeof value === "string" && value.length >= 8 && !"[REDACTED]".includes(value);

const secretKey = (key) => /(?:password|passwd|secret|authorization|token|api[_-]?key)$/i.test(key);
const TOKEN_PATTERN = /\b(?:sk-[A-Za-z0-9_-]{20,}|gh[pousr]_[A-Za-z0-9]{20,}|glpat-[A-Za-z0-9_-]{20,}|xox[abprs]-[A-Za-z0-9-]{10,}|AKIA[0-9A-Z]{16})\b/g;
const URL_PASSWORD_PATTERN = /(:\/\/[^/\s:@]+:)[^@\s/]+@/g;
const maskFormats = (text) => redactKeyBlocks(text).replace(TOKEN_PATTERN, "[REDACTED]").replace(URL_PASSWORD_PATTERN, "$1[REDACTED]@");

// Physical-file checks supplement the complete structural row policy. Literal
// configured values use bytes; ASCII token/key/URL formats share the string matcher.
export function createStorageByteMatcher({ secrets = [] } = {}) {
  const known = [...new Set(secrets.filter((value) => value !== undefined && value !== null && value !== ""))];
  if (known.some((value) => !isMaskableSecret(value))) throw Object.assign(new Error("Unsupported credential configuration"), { code: "SECRET_CONFIG" });
  const values = known.map((value) => Buffer.from(value));
  return {
    overlap: Math.max(512, ...values.map((value) => value.length)),
    unsafe(bytes) {
      if (values.some((value) => bytes.includes(value))) return true;
      const text = bytes.toString("latin1");
      return maskFormats(text) !== text;
    },
  };
}

// A JSON object in prose still has sibling keys. Scrub it atomically before the
// assignment scanner can rename one key without seeing a colliding public key.
function embeddedJson(text, sanitize) {
  const patches = [];
  const propertyString = /"(?:\\.|[^"\\\r\n])*"/y;
  let budget = text.length * 8 + 1024;
  const spend = (count = 1) => {
    budget -= count;
    if (budget < 0) throw Object.assign(new Error("Content exceeds sanitizer complexity"), { code: "STORAGE_COMPLEXITY" });
  };
  function inspect(first, last, nesting = 0) {
    if (nesting >= 128) throw Object.assign(new Error("Content exceeds sanitizer complexity"), { code: "STORAGE_COMPLEXITY" });
    for (let at = first; at < last; at++) {
      spend();
      if (text[at] === '"' && (at === 0 || text[at - 1] !== "\\")) {
        propertyString.lastIndex = at;
        const literal = propertyString.exec(text);
        if (literal && propertyString.lastIndex <= last) {
          let next = propertyString.lastIndex;
          while (next < last && /\s/.test(text[next])) next++;
          if (text[next] === ":") {
            try {
              parseStorageJson(literal[0]);
              // assignments() owns a quoted property and its complete value.
              // Formatting JSON-shaped text inside its name changes the key.
              at = propertyString.lastIndex - 1;
              continue;
            } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
          }
        }
      }
      if (text[at] !== "{" && text[at] !== "[") continue;
      const start = at, stack = [text[at]];
      let quote = null, escaped = false, end = at + 1, closed = false;
      for (; end < last; end++) {
        spend();
        const char = text[end];
        if (quote) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === quote) quote = null;
        } else if (char === '"' || char === "'") quote = char;
        else if (char === "{" || char === "[") {
          stack.push(char);
          if (stack.length >= 128) throw Object.assign(new Error("Content exceeds sanitizer complexity"), { code: "STORAGE_COMPLEXITY" });
        } else if (char === "}" || char === "]") {
          const opening = stack.pop();
          if ((opening === "{" && char !== "}") || (opening === "[" && char !== "]")) break;
          if (!stack.length) { closed = true; end++; break; }
        }
      }
      let parsed, valid = false;
      if (closed) {
        spend(end - start);
        try { parsed = parseStorageJson(text.slice(start, end)); valid = parsed !== null && typeof parsed === "object"; } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
      }
      if (valid) {
        const safe = sanitize(parsed);
        patches.push({ start, end, value: JSON.stringify(safe) });
      } else inspect(start + 1, closed ? end - 1 : end, nesting + 1);
      at = end - 1;
    }
  }
  inspect(0, text.length);
  let from = 0;
  const parts = [];
  for (const patch of patches) { parts.push(text.slice(from, patch.start), patch.value); from = patch.end; }
  return patches.length ? parts.join("") + text.slice(from) : text;
}

// Decode standalone JSON string literals in prose in a separate pass, so ordinary
// prose quotes cannot hide an independently valid object from the compound pass.
function quotedJson(text, sanitize) {
  const parts = [];
  let from = 0;
  for (let at = 0; at < text.length; at++) {
    if (text[at] !== '"' || (at > 0 && text[at - 1] === "\\")) continue;
    const start = at;
    let end = at + 1, escaped = false, closed = false;
    for (; end < text.length; end++) {
      const char = text[end];
      if (char === "\n" || char === "\r") break;
      if (escaped) escaped = false;
      else if (char === "\\") escaped = true;
      else if (char === '"') { closed = true; end++; break; }
    }
    if (closed) {
      let next = end;
      while (next < text.length && /\s/.test(text[next])) next++;
      // Property names must retain their private context until the complete
      // entry is processed by assignments(), which also canonicalizes the key.
      if (text[next] === ":") { at = end - 1; continue; }
      let parsed, valid = false;
      try { parsed = parseStorageJson(text.slice(start, end)); valid = true; } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
      if (valid) {
        const safe = sanitize(parsed);
        parts.push(text.slice(from, start), JSON.stringify(safe)); from = end;
      }
    }
    // Even an incomplete literal advances to its line end: escaped quotes are never retried quadratically.
    at = end - 1;
  }
  return parts.length ? parts.join("") + text.slice(from) : text;
}

// Credential assignments also occur inside text (JSON snippets, prompts, output and diffs).
// Scan the key first so an unrelated assignment cannot swallow a later secret assignment.
function assignments(text, sanitize, privateNameOf, noteRedaction) {
  // Escaped quotes cannot start keys; retrying each one makes malformed input quadratic.
  const keys = /((?<!\\)(?:"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*')|\b[A-Za-z_][A-Za-z0-9_-]*)(\s*[:=]\s*)/g;
  // A complete JSON document can be scrubbed structurally, including credentials inside
  // a string value, without mistaking its punctuation for a free-form value boundary.
  if (/^\s*[\[{"]/.test(text)) {
    let parsed; try { parsed = parseStorageJson(text); } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    if (parsed !== null && (typeof parsed === "object" || typeof parsed === "string")) {
      const safe = sanitize(parsed);
      return JSON.stringify(safe);
    }
  }
  text = quotedJson(embeddedJson(text, sanitize), sanitize);
  const parts = []; let from = 0, match;
  while ((match = keys.exec(text))) {
    let name = match[1];
    const quoted = name.startsWith('"') || name.startsWith("'");
    if (name.startsWith('"')) {
      try { name = parseStorageJson(name); }
      catch (error) { if (!(error instanceof SyntaxError)) throw error; name = name.slice(1, -1); }
    } else if (quoted) name = name.slice(1, -1);
    // Property names share the same policy, including configured opaque credentials.
    // A private name makes the whole entry private, not only its value.
    const privateName = privateNameOf(name);
    const start = keys.lastIndex, first = text[start];
    let end = start;
    if (first === "{" || first === "[") {
      let depth = 0, quote = null, escaped = false;
      for (; end < text.length; end++) {
        const char = text[end];
        if (quote) {
          if (escaped) escaped = false;
          else if (char === "\\") escaped = true;
          else if (char === quote) quote = null;
        } else if (char === '"' || char === "'") quote = char;
        else if (char === "{" || char === "[") depth++;
        else if ((char === "}" || char === "]") && --depth === 0) { end++; break; }
      }
    } else {
      const value = /^(?:"(?:\\[\s\S]|[^"\\])*(?:"|\\?$)|'(?:\\[\s\S]|[^'\\])*(?:'|\\?$)|(?:token|bearer|basic)\s+[^\s"',;}\]]+|[^\s"',;}\]]+)/i.exec(text.slice(start));
      if (value) end += value[0].length;
    }
    if (!privateName && !secretKey(name)) {
      // Decode complete JSON values inside prose too: literal replacement alone
      // cannot see an opaque credential represented with JSON escapes.
      if (match[1].startsWith('"') && match[2].trim() === ":" && ['"', "{", "["].includes(first)) {
        let parsed, valid = false;
        try { parsed = parseStorageJson(text.slice(start, end)); valid = true; } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
        if (valid) {
          const safe = sanitize(parsed);
          parts.push(text.slice(from, match.index), JSON.stringify(name), match[2], JSON.stringify(safe));
          from = keys.lastIndex = end;
          continue;
        }
      }
      // Quoted text is not permission to skip assignments inside it.
      if (quoted) keys.lastIndex = match.index + 1;
      continue;
    }
    // Only a complete JSON value gives an unambiguous boundary. In free-form text,
    // punctuation, spaces and a redaction-marker prefix may all be part of the secret.
    let jsonValue = false;
    if (match[1].startsWith('"') && match[2].trim() === ":" && ['"', "{", "["].includes(first)) {
      try {
        parseStorageJson(text.slice(start, end));
        let next = end; while (next < text.length && /\s/.test(text[next])) next++;
        jsonValue = next === text.length || /[,}\]]/.test(text[next]);
      } catch (error) { if (!(error instanceof SyntaxError)) throw error; }
    }
    if (!jsonValue) {
      const boundary = /[\r\n]/.exec(text.slice(end));
      end = boundary ? end + boundary.index : text.length;
    }
    noteRedaction();
    if (privateName) parts.push(text.slice(from, match.index), '"[REDACTED]"', match[2], '"[REDACTED]"');
    else parts.push(text.slice(from, match.index), match[1].startsWith('"') ? JSON.stringify(name) : match[1], match[2], '"[REDACTED]"');
    from = keys.lastIndex = end;
  }
  return parts.length ? parts.join("") + text.slice(from) : text;
}

const MAX_CACHE_GENERATION_CHARS = 32_000_000;
const MAX_CACHE_ENTRY_CHARS = 1_000_000;

// Two-generation text cache bounded by key characters; only clean strings enter it.
export class SafeTextCache {
  #current = new Map();
  #previous = new Map();
  #currentChars = 0;
  #previousChars = 0;
  #maxGenerationChars;
  #maxEntryChars;

  constructor({ maxGenerationChars = MAX_CACHE_GENERATION_CHARS, maxEntryChars = MAX_CACHE_ENTRY_CHARS } = {}) {
    this.#maxGenerationChars = maxGenerationChars;
    this.#maxEntryChars = maxEntryChars;
  }

  get size() { return this.#current.size + this.#previous.size; }
  get chars() { return this.#currentChars + this.#previousChars; }

  has(key) { return this.#current.has(key) || this.#previous.has(key); }

  *entries() {
    yield* this.#current.entries();
    yield* this.#previous.entries();
  }

  get(key) {
    const hit = this.#current.get(key);
    if (hit !== undefined) return hit;
    if (!this.#previous.size) return undefined;
    const previous = this.#previous.get(key);
    if (previous === undefined) return undefined;
    this.#previous.delete(key);
    this.#previousChars -= key.length;
    this.set(key, previous);
    return previous;
  }

  set(key, value) {
    if (key.length > this.#maxEntryChars) return false;
    if (this.#current.has(key)) {
      this.#current.set(key, value);
      return true;
    }
    if (this.#previous.delete(key)) this.#previousChars -= key.length;
    if (this.#currentChars + key.length > this.#maxGenerationChars && this.#current.size > 0) {
      this.#previous = this.#current;
      this.#previousChars = this.#currentChars;
      this.#current = new Map();
      this.#currentChars = 0;
    }
    this.#current.set(key, value);
    this.#currentChars += key.length;
    return true;
  }
}

// One policy owns all string, value and property-name paths. The configured matcher
// stays private and follows recursive JSON traversal rather than a separate value-only pass.
export function createStoragePolicy({ secrets = [], memory = new SafeTextCache() } = {}) {
  const known = [...new Set(secrets.filter((value) => value !== undefined && value !== null && value !== ""))];
  if (known.some((value) => !isMaskableSecret(value))) throw Object.assign(new Error("Unsupported credential configuration"), { code: "SECRET_CONFIG" });
  known.sort((a, b) => b.length - a.length);
  const escaped = known.map((secret) => secret.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
  const pattern = escaped.length ? new RegExp(escaped.join("|"), "g") : null;
  const maskKnown = (text) => pattern ? text.replace(pattern, "[REDACTED]") : text;
  let depth = 0, textDepth = 0, redactions = 0;
  const noteRedaction = () => { redactions++; };
  function privateNameOf(name) {
    const before = redactions;
    sanitize(name);
    // Canonical JSON formatting is not evidence that a property is private.
    return redactions !== before;
  }
  function sanitize(value, key = "") {
    if (depth >= 128) throw Object.assign(new Error("Content exceeds sanitizer complexity"), { code: "STORAGE_COMPLEXITY" });
    depth++;
    try {
      if (secretKey(key)) { noteRedaction(); return "[REDACTED]"; }
      if (typeof value === "string") {
        const cached = memory.get(value);
        if (cached !== undefined) return cached;
        const before = redactions;
        // Parse before literal replacement, so a credential-bearing JSON property name
        // is still identifiable and its whole entry, not just its name, becomes private.
        let text;
        textDepth++;
        try { text = assignments(value, sanitize, privateNameOf, noteRedaction); }
        finally { textDepth--; }
        const masked = maskKnown(maskFormats(text));
        if (masked !== text) noteRedaction();
        // Remember only complete texts: a quoted fragment in password="value" looks harmless until the outer assignment masks it.
        if (redactions === before && textDepth === 0) memory.set(value, masked);
        return masked;
      }
      if (Array.isArray(value)) return value.map((entry) => sanitize(entry));
      if (value && typeof value === "object") {
        const names = new Set(), entries = [];
        for (const [name, entry] of Object.entries(value)) {
          const privateName = privateNameOf(name);
          const outputName = privateName ? "[REDACTED]" : name;
          if (names.has(outputName)) throw Object.assign(new Error("Redacted field names collide"), { code: "CREDENTIAL_KEY_COLLISION" });
          names.add(outputName);
          entries.push([outputName, privateName ? "[REDACTED]" : sanitize(entry, name)]);
        }
        return Object.fromEntries(entries);
      }
      return value;
    } finally { depth--; }
  }
  return sanitize;
}

const defaultPolicy = createStoragePolicy();
export const storageSafe = (value, key = "") => defaultPolicy(value, key);
