// One log message on request (issue #46, R-51-17): only a file that the reader listed (`ai-log/<name>.md` from an
// event, never a path from the request; the file lies in its day folder or at the top), within the real project root,
// no symbolic link, at most `maxBytes`. The
// header line and the YAML block are left out; they are in the event. The header reader (ailog.mjs) stays apart: it
// never reads a body.
import { lstat } from "node:fs/promises";
import { relative } from "node:path";
import { sourceError } from "../errors.mjs";
import { findLog } from "../log-directory.mjs";
import { readHead, realInside } from "./files.mjs";

export const MAX_MESSAGE_BYTES = 256 * 1024;

// bodyOf drops the header line and the first YAML block of a log entry.
export function bodyOf(text) {
  const lines = text.split(/\r?\n/);
  let at = 1;
  while (at < lines.length && lines[at].trim() === "") at++;
  if (lines[at]?.trim() === "```yaml") {
    const end = lines.findIndex((line, index) => index > at && line.trim() === "```");
    at = end < 0 ? lines.length : end + 1;
  }
  return lines.slice(at).join("\n").replace(/^\s+/, "");
}

export async function readLogMessage({ root, file, maxBytes = MAX_MESSAGE_BYTES }) {
  if (typeof file !== "string" || !/^ai-log\/[\w.-]+\.md$/.test(file)) throw sourceError("INVALID", "Log entry unknown");
  const base = realInside(root, "ai-log");
  // The path as listed (not the resolved one): a symlink in ai-log is not a file, even with a target inside.
  const listed = base === null ? null : await findLog(base, file.slice("ai-log/".length));
  const path = listed === null ? null : realInside(root, `ai-log/${relative(base, listed)}`);
  if (path === null) throw sourceError("ENOENT", "Log entry no longer present");
  const info = await lstat(listed);
  if (!info.isFile()) throw sourceError("NOT_FILE", "Log entry is not a file");
  const truncated = info.size > maxBytes;
  const body = bodyOf(await readHead(path, maxBytes, info.size));
  // A cut can split a multi-byte character; the replacement character at the end is dropped.
  return { markdown: truncated ? body.replace(/\uFFFD$/, "") : body, truncated, bytes: info.size };
}
