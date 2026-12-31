// Bounded reading of project files (R-51-02, R-51-14): only relative paths whose real path (after resolving
// all symlinks, including in parent directories) lies within the real project root; size limit.
import { constants, lstatSync, readdirSync, readFileSync, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { join, normalize, sep } from "node:path";
import { sourceError } from "../errors.mjs";

export function safeRelative(relativePath) {
  const normalized = normalize(relativePath);
  if (normalized.startsWith("..") || normalized.startsWith(sep) || normalized.includes(`${sep}..${sep}`) || normalized.includes("\0")) {
    throw sourceError("FORBIDDEN", "Path outside the project root");
  }
  return normalized;
}

// realInside returns the real path if it exists and lies within the real root; null if it is missing.
export function realInside(root, relativePath) {
  const realRoot = realpathSync(root);
  let real;
  try {
    real = realpathSync(join(realRoot, safeRelative(relativePath)));
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw sourceError("READ", `${relativePath} unreadable (${error.code ?? "error"})`);
  }
  if (real !== realRoot && !real.startsWith(realRoot + sep)) throw sourceError("FORBIDDEN", `${relativePath} points outside the project root`);
  return real;
}

export function readLimited(root, relativePath, maxBytes) {
  const path = realInside(root, relativePath);
  if (path === null) return null;
  const info = lstatSync(path);
  if (!info.isFile()) throw sourceError("NOT_FILE", `${relativePath} is not a file`);
  if (info.size > maxBytes) throw sourceError("TOO_LARGE", `${relativePath} is larger than ${maxBytes} bytes`);
  return readFileSync(path, "utf8");
}

export function listMarkdown(root, relativeDir) {
  const path = realInside(root, relativeDir);
  if (path === null || !lstatSync(path).isDirectory()) return null;
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isFile() && entry.name.endsWith(".md"))
    .map((entry) => entry.name)
    .sort();
}

// listDirectories returns the names of the sub-directories of a directory (sorted); null if it is missing.
export function listDirectories(root, relativeDir) {
  const path = realInside(root, relativeDir);
  if (path === null || !lstatSync(path).isDirectory()) return null;
  return readdirSync(path, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

// readHead reads the first `maxBytes` (at most `size`) of a file without following a symlink at the last component.
export async function readHead(path, maxBytes, size) {
  const handle = await open(path, constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
  try {
    const buffer = Buffer.alloc(Math.min(maxBytes, size));
    const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0);
    return buffer.subarray(0, bytesRead).toString("utf8");
  } finally {
    await handle.close();
  }
}
