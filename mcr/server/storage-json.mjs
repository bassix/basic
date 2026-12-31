// JSON.parse is lossy for duplicate properties. Validate decoded keys before its
// result is used, keeping the same bounded nesting as the credential policy.
export function parseStorageJson(text) {
  const parsed = JSON.parse(text);
  let at = 0;
  const whitespace = () => { while (at < text.length && /\s/.test(text[at])) at++; };
  function string(key = false) {
    const start = at++;
    while (at < text.length) {
      const char = text[at++];
      if (char === "\\") at++;
      else if (char === '"') return key ? JSON.parse(text.slice(start, at)) : undefined;
    }
  }
  function value(depth = 0) {
    if (depth >= 128) throw Object.assign(new Error("Content exceeds sanitizer complexity"), { code: "STORAGE_COMPLEXITY" });
    whitespace();
    const char = text[at];
    if (char === "{") {
      at++;
      whitespace();
      const keys = new Set();
      if (text[at] === "}") { at++; return; }
      while (at < text.length) {
        whitespace();
        const key = string(true);
        if (keys.has(key)) throw Object.assign(new Error("Duplicate JSON properties"), { code: "CREDENTIAL_KEY_COLLISION" });
        keys.add(key);
        whitespace();
        at++; // Colon: JSON.parse has already validated the grammar.
        value(depth + 1);
        whitespace();
        if (text[at++] === "}") return;
      }
    } else if (char === "[") {
      at++;
      whitespace();
      if (text[at] === "]") { at++; return; }
      while (at < text.length) {
        value(depth + 1);
        whitespace();
        if (text[at++] === "]") return;
      }
    } else if (char === '"') string();
    else while (at < text.length && !/[\s,}\]]/.test(text[at])) at++;
  }
  value();
  return parsed;
}
