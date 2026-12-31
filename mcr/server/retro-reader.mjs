import { constants, lstatSync, realpathSync } from "node:fs";
import { open } from "node:fs/promises";
import { join } from "node:path";
import { realInside } from "./adapters/files.mjs";

const MAX_BYTES = 128 * 1024;
// The route accepts a collected issue number, never a filename supplied by a client.
export async function readRetrospective(root, number) {
  if (!Number.isSafeInteger(number) || number < 1) throw new Error("Retrospective unavailable");
  const path = realInside(root, `docs/retro/${number}.md`);
  if (!path) return null;
  if (path !== join(realpathSync(root), "docs", "retro", `${number}.md`)) throw new Error("Retrospective unavailable");
  const before = lstatSync(path);
  if (!before.isFile() || before.nlink !== 1) throw new Error("Retrospective unavailable");
  const handle = await open(path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino || info.nlink !== 1) throw new Error("Retrospective unavailable");
    const bytes = Buffer.alloc(Math.min(info.size, MAX_BYTES));
    const read = await handle.read(bytes, 0, bytes.length, 0);
    let markdown = bytes.subarray(0, read.bytesRead).toString("utf8");
    const truncated = info.size > MAX_BYTES;
    if (truncated) markdown = markdown.slice(0, Math.max(0, markdown.lastIndexOf("\n")));
    return { markdown, truncated };
  } finally { await handle.close(); }
}
