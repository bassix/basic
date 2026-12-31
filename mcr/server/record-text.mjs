export function clippedText(value, bytes = 256) {
  if (typeof value !== "string") return "";
  const buffer = Buffer.from(value);
  let end = Math.min(buffer.length, bytes);
  while (end > 0 && (buffer[end] & 0xc0) === 0x80) end -= 1;
  const prefix = buffer.subarray(0, end).toString("utf8");
  // JSON escaping counts too: control/quote-heavy metadata must not evade the response-size budget.
  if (Buffer.byteLength(JSON.stringify(prefix)) <= bytes + 2) return prefix;
  let result = "", used = 0;
  for (const character of prefix) {
    const cost = Buffer.byteLength(JSON.stringify(character)) - 2;
    if (used + cost > bytes) break;
    result += character;
    used += cost;
  }
  return result;
}

