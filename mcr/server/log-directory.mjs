// Shared listing cache for ai-log/: listing through the container mount is slow, and three readers need the same answer.
// Logs lie in ai-log/YYYY/MM/DD/<name>; older ones may still lie at the top. The name is the identity in both places.
import * as fs from "node:fs/promises";
import { join } from "node:path";

// One cached listing per folder; a smaller limit would evict day folders on every walk.
const MAX_DIRECTORIES = 8192;
const DATED = /^(\d{4})(\d{2})(\d{2})-\d{6}-/;
const directories = new Map();

function stampOf(info) {
  return `${info.mtimeMs}:${info.ctimeMs}:${info.ino}`;
}

function remember(base, entry) {
  if (!directories.has(base) && directories.size >= MAX_DIRECTORIES) {
    directories.delete(directories.keys().next().value);
  }
  directories.set(base, entry);
}

export async function listLogDirectory(base, { stat = fs.stat, readdir = fs.readdir } = fs) {
  let info;
  try {
    info = await stat(base);
  } catch (error) {
    const existing = directories.get(base);
    if (existing) {
      existing.running = null;
      directories.delete(base);
    }
    throw error;
  }

  const stamp = stampOf(info);
  const existing = directories.get(base);
  if (existing?.entries && existing.stamp === stamp) return existing.entries;
  if (existing?.running) return existing.running;

  const entry = { stamp, entries: null, running: null };
  remember(base, entry);
  const listing = (async () => {
    try {
      const frozen = Object.freeze(await readdir(base, { withFileTypes: true }));
      if (directories.get(base) === entry) {
        entry.entries = frozen;
        entry.running = null;
      }
      return frozen;
    } catch (error) {
      if (directories.get(base) === entry) {
        entry.running = null;
        directories.delete(base);
      }
      throw error;
    }
  })();
  // Avoid unhandled rejections if all callers stop waiting before a failing listing settles.
  listing.catch(() => {});
  if (directories.get(base) === entry) entry.running = listing;
  return listing;
}

async function listIfPresent(folder, deps) {
  try {
    return await listLogDirectory(folder, deps);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return [];
    throw error;
  }
}

// Real folders only: a Dirent of a symbolic link is no directory, so links are never followed.
const subfolders = (parent, entries, pattern) => entries
  .filter((entry) => entry.isDirectory() && pattern.test(entry.name))
  .map((entry) => (parent ? `${parent}/${entry.name}` : entry.name));

async function dayFolders(base, top, deps) {
  let folders = subfolders("", top, /^\d{4}$/);
  for (let level = 0; level < 2; level++) {
    folders = (await Promise.all(folders.map(async (folder) => subfolders(folder, await listIfPresent(join(base, folder), deps), /^\d{2}$/)))).flat();
  }
  return folders.sort().reverse();
}

const logOf = (folder, entry) => ({ name: entry.name, path: folder ? `${folder}/${entry.name}` : entry.name });
// A link is never a log: the Dirent of one is no file.
const isLog = (entry) => entry.name.endsWith(".md") && entry.isFile();
const byName = (a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

// Returns { entries: [{ name, path }] sorted by name, total }. `path` is relative to base. With `newest`, only the
// last names are returned; `total` still counts every log, from the cached listings of the older folders.
export async function listLogs(base, { newest = Infinity } = {}, deps = fs) {
  // The top first: a file that is moved meanwhile is then seen twice (and counted once), never missed.
  const top = await listLogDirectory(base, deps);
  const folders = await dayFolders(base, top, deps);
  const days = await Promise.all(folders.map(async (folder) => {
    const day = folder.replaceAll("/", "");
    const logs = new Map();
    for (const entry of await listIfPresent(join(base, folder), deps)) {
      if (isLog(entry) && DATED.test(entry.name) && entry.name.startsWith(day)) logs.set(entry.name, logOf(folder, entry));
    }
    return { day, logs };
  }));
  const byDay = new Map(days.map(({ day, logs }) => [day, logs]));
  const entries = top
    .filter((entry) => isLog(entry) && !byDay.get(entry.name.slice(0, 8))?.has(entry.name))
    .map((entry) => logOf("", entry));
  let total = entries.length;
  let taken = 0;
  for (const { logs } of days) {
    total += logs.size;
    if (taken >= newest) continue;
    for (const log of logs.values()) entries.push(log);
    taken += logs.size;
  }
  entries.sort(byName);
  return { entries: entries.slice(Math.max(0, entries.length - newest)), total };
}

async function infoOf(path) {
  try {
    return await fs.lstat(path);
  } catch (error) {
    if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
    throw error;
  }
}

const isLogFile = async (path) => (await infoOf(path))?.isFile() ?? false;

async function inDayFolder(base, name) {
  const date = DATED.exec(name);
  if (!date) return null;
  let folder = base;
  for (const part of date.slice(1)) {
    folder = join(folder, part);
    if (!(await infoOf(folder))?.isDirectory()) return null;
  }
  const path = join(folder, name);
  return (await isLogFile(path)) ? path : null;
}

// The absolute path of one log by its name, day folder first, or null. The second look at the day folder covers a
// file that was moved between the first two.
export async function findLog(base, name) {
  const top = join(base, name);
  return (await inDayFolder(base, name)) ?? ((await isLogFile(top)) ? top : await inDayFolder(base, name));
}

export function forgetLogDirectories() {
  directories.clear();
}
