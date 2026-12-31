// Reader for the local Git of the project root (R-51-07, R-51-15, catalog Q-GIT, K-83). Only fixed read-only commands,
// no fetch. No read may start a command from the configuration or attributes of the observed repository or
// write there (review #14, rounds 2 and 3, plus pre-review). That is why Git never reads its configuration:
// Each fetch creates a private Git directory under mcr/var/tmp with minimal configuration (no filters, remotes,
// helper processes, hooks), without info/attributes, with copies of HEAD, references and index (without symbolic links,
// bounded by entries, bytes and time) and with the real objects
// only via objects/info/alternates. Git runs with --git-dir on this copy and --work-tree on the project;
// attributes of the working tree come from the empty tree (--attr-source), GIT_NO_LAZY_FETCH prevents object fetches.
// If Git does write something (index refresh, split-index timestamp), it only affects the copy.
import { createReadStream, existsSync, lstatSync, readFileSync } from "node:fs";
import { lstat, opendir } from "node:fs/promises";
import { Transform } from "node:stream";
import { pipeline } from "node:stream/promises";
import { basename, join, resolve } from "node:path";
import { sourceError } from "../errors.mjs";
import { createWorkJail } from "../jail.mjs";
import { minimalEnv, runFixed } from "./run-fixed.mjs";

const EMPTY_TREE = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
// The index was written on the host; in the container every file has another inode and owner, and without this Git reads the content of all files in every cycle.
const SAFE_CONFIG = ["-c", "core.fsmonitor=false", "-c", "core.untrackedCache=false", "-c", "core.splitIndex=false", "-c", "core.attributesFile=/dev/null", "-c", "log.showSignature=false", "-c", "status.submoduleSummary=false", "-c", "core.checkStat=minimal", "-c", "core.trustctime=false"];
const MAX_SMALL_FILE = 1024 * 1024;

function readSmall(path) {
  const info = lstatSync(path, { throwIfNoEntry: false });
  if (!info || !info.isFile() || info.size > MAX_SMALL_FILE) return null;
  return readFileSync(path, "utf8");
}

// resolveGitDirs finds the Git directory of the root (also for linked worktrees with a `.git` file) and the
// common directory with objects and references. Only `.git`, `commondir` and `config` are read, as text.
export function resolveGitDirs(root) {
  const dotGit = join(root, ".git");
  const info = lstatSync(dotGit, { throwIfNoEntry: false });
  if (!info) throw sourceError("NO_REPO", "no Git repository in the project root");
  let gitDir = dotGit;
  if (info.isFile()) {
    const match = /^gitdir:\s*(.+?)\s*$/m.exec(readSmall(dotGit) ?? "");
    if (!match) throw sourceError("NO_REPO", ".git does not point to a Git directory");
    gitDir = resolve(root, match[1]);
  } else if (!info.isDirectory()) {
    throw sourceError("NO_REPO", ".git is neither a file nor a directory");
  }
  const common = readSmall(join(gitDir, "commondir"));
  return { gitDir, commonDir: common ? resolve(gitDir, common.trim()) : gitDir };
}

// repositoryFormat takes over only the format settings Git needs for reading (object format, reference storage).
export function repositoryFormat(commonDir) {
  const text = readSmall(join(commonDir, "config")) ?? "";
  const version = /^\s*repositoryformatversion\s*=\s*(\d+)\s*$/im.exec(text)?.[1] ?? "0";
  const objectFormat = /^\s*objectformat\s*=\s*(sha1|sha256)\s*$/im.exec(text)?.[1] ?? null;
  const refStorage = /^\s*refstorage\s*=\s*(files|reftable)\s*$/im.exec(text)?.[1] ?? null;
  return { version: version === "1" ? "1" : "0", objectFormat, refStorage };
}

// Limits for the copy (review #14, round 4 and pre-review for round 5): time and quantity are enforced in the same loop
// that walks and copies, not in a measurement beforehand. Every entry (including a directory) counts,
// every byte counts when writing; the abort signal is checked per entry and per data block. Exceeding a limit means
// the source fails, not silent truncation.
export const COPY_LIMITS = { files: 20000, bytes: 64 * 1024 * 1024 };

function createBudget(limits, signal, jail) {
  const budget = {
    entries: 0,
    bytes: 0,
    // check runs per entry and per data block: time limit and storage limit immediately before the next access.
    check() {
      if (signal?.aborted) throw sourceError("TIMEOUT", "Time limit exceeded while building the Git copy");
      jail.check();
    },
    entry() {
      budget.check();
      if (++budget.entries > limits.files) throw sourceError("TOO_LARGE", `Git data too large for the copy (more than ${limits.files} entries)`);
    },
    add(size) {
      budget.check();
      budget.bytes += size;
      if (budget.bytes > limits.bytes) throw sourceError("TOO_LARGE", `Git data too large for the copy (more than ${limits.bytes} bytes)`);
    },
  };
  return budget;
}

const missing = (error) => {
  if (error.code === "ENOENT" || error.code === "ENOTDIR") return null;
  throw error;
};

// copyFileBounded counts the bytes while copying; the signal also aborts a running data stream.
async function copyFileBounded(from, rel, budget, signal, jail) {
  const counter = new Transform({
    transform(chunk, _encoding, done) {
      try {
        budget.add(chunk.length);
        done(null, chunk);
      } catch (error) {
        done(error);
      }
    },
  });
  const options = signal instanceof AbortSignal ? { signal } : {};
  const target = await jail.openNew(rel);
  try {
    await pipeline(createReadStream(from), counter, target.createWriteStream(), options);
  } catch (error) {
    if (error.name === "AbortError") budget.check();
    if (error.code === "ENOENT" && !existsSync(from)) {
      // Source vanished while reading: do not leave an empty partial copy behind, Git would read it as a broken reference.
      jail.remove(rel);
      return;
    }
    throw error;
  } finally {
    await target.close().catch(() => {});
  }
}

// copyBounded copies files and directories without following links; links, sockets and devices are skipped,
// anything that vanishes in between (pack-refs, gc) is missing from the copy.
async function copyBounded(from, rel, budget, signal, jail) {
  // Every entry walked counts, including skipped links and special files.
  budget.entry();
  const info = await lstat(from).catch(missing);
  if (!info || !(info.isFile() || info.isDirectory())) return;
  if (info.isFile()) return copyFileBounded(from, rel, budget, signal, jail);
  jail.mkdir(rel);
  const dir = await opendir(from).catch(missing);
  if (!dir) return;
  for await (const entry of dir) await copyBounded(join(from, entry.name), join(rel, entry.name), budget, signal, jail);
}

// sharedIndexFiles reads the names in the Git directory with the same quantity and time limit.
async function sharedIndexFiles(gitDir, budget) {
  const names = [];
  for await (const entry of await opendir(gitDir)) {
    budget.entry();
    if (/^sharedindex\.[0-9a-f]+$/.test(entry.name)) names.push(entry.name);
  }
  return names;
}

// buildPrivateGitDir creates the copy asynchronously and bounded and returns its real path; the caller
// removes it. If building fails or ends early, the function removes it itself. Writing happens only
// through jail (relative paths under mcr/var/tmp), never directly.
export async function buildPrivateGitDir(tmpDir, { gitDir, commonDir }, { signal, limits = COPY_LIMITS, jail = createWorkJail(tmpDir) } = {}) {
  const budget = createBudget(limits, signal, jail);
  budget.check();
  const name = jail.mkdtemp("git-");
  const at = (...parts) => join(name, ...parts);
  try {
    const format = repositoryFormat(commonDir);
    const config = ["[core]", `\trepositoryformatversion = ${format.version}`, "\tbare = false", "\tfsmonitor = false", "\thooksPath = /dev/null"];
    if (format.objectFormat || format.refStorage) {
      config.push("[extensions]");
      if (format.objectFormat) config.push(`\tobjectformat = ${format.objectFormat}`);
      if (format.refStorage) config.push(`\trefstorage = ${format.refStorage}`);
    }
    jail.writeNew(at("config"), `${config.join("\n")}\n`);
    jail.writeNew(at("HEAD"), readSmall(join(gitDir, "HEAD")) ?? "");
    jail.mkdirs(at("objects", "info"));
    jail.writeNew(at("objects", "info", "alternates"), `${join(commonDir, "objects")}\n`);
    const sources = [
      ...["refs", "reftable", "packed-refs", "shallow"].map((source) => ({ from: join(commonDir, source), to: source })),
      { from: join(gitDir, "index"), to: "index" },
      ...(await sharedIndexFiles(gitDir, budget)).map((source) => ({ from: join(gitDir, source), to: source })),
    ];
    for (const source of sources) await copyBounded(source.from, at(source.to), budget, signal, jail);
    jail.mkdir(at("refs"));
    // Ignore patterns start no programs; without them, excluded files would count as unversioned.
    const exclude = readSmall(join(commonDir, "info", "exclude"));
    if (exclude !== null) {
      jail.mkdir(at("info"));
      jail.writeNew(at("info", "exclude"), exclude);
    }
    budget.check();
    return jail.path(name);
  } catch (error) {
    removeInside(jail, name);
    throw error;
  }
}

// removeInside removes the copy only through jail; if the working directory was replaced, it stays for cleanup
// at the next start rather than deleting through a link outside storage.
function removeInside(jail, name) {
  try {
    jail.remove(name);
  } catch {
    // Check failed: delete nothing.
  }
}

async function optional(promise) {
  try {
    return (await promise).trim() || null;
  } catch (error) {
    if (error.code === "EXIT") return null;
    throw error;
  }
}

export function createGitAdapter({ root, tmpDir, timeoutMs = 15000 }) {
  let cachedRoot;
  const jail = createWorkJail(tmpDir);
  const env = minimalEnv({ GIT_ATTR_NOSYSTEM: "1", GIT_CONFIG_NOSYSTEM: "1", GIT_NO_LAZY_FETCH: "1", GIT_NO_REPLACE_OBJECTS: "1" });
  return {
    id: "git",
    async run({ signal } = {}) {
      jail.check();
      const privateDir = await buildPrivateGitDir(tmpDir, resolveGitDirs(root), { signal, jail });
      const git = (args) => runFixed("git", ["--no-optional-locks", `--git-dir=${privateDir}`, `--work-tree=${root}`, `--attr-source=${EMPTY_TREE}`, ...SAFE_CONFIG, ...args], { cwd: root, timeoutMs, signal, env });
      try {
        const head = (await git(["rev-parse", "HEAD"])).trim();
        // allSettled: run ends only when all processes have ended, even if one fails early (review #14,
        // round 7); otherwise a sibling would keep running while the copy is already removed and the service shuts down.
        const settled = await Promise.allSettled([
          optional(git(["symbolic-ref", "--short", "-q", "HEAD"])),
          optional(git(["rev-parse", "--verify", "-q", "refs/heads/main"])),
          optional(git(["log", "-1", "--format=%cI", "HEAD"])),
          cachedRoot?.head === head ? cachedRoot.timestamps : optional(git(["log", "--max-parents=0", "--format=%cI", "HEAD"])),
          git(["status", "--porcelain=v1", "--untracked-files=normal", "--ignore-submodules=all"]),
        ]);
        const failed = settled.find((result) => result.status === "rejected");
        if (failed) throw failed.reason;
        const [branch, main, committedAt, timestamps, status] = settled.map((result) => result.value);
        if (timestamps) cachedRoot = { head, timestamps };
        const roots = (timestamps ?? "").split("\n").map(Date.parse).filter(Number.isFinite);
        const lines = status.split("\n").filter(Boolean);
        return {
          data: {
            head,
            branch,
            detached: branch === null,
            head_committed_at: committedAt,
            first_committed_at: roots.length ? new Date(Math.min(...roots)).toISOString() : null,
            local_main: main,
            changed_tracked: lines.filter((line) => !line.startsWith("??")).length,
            untracked: lines.filter((line) => line.startsWith("??")).length,
          },
        };
      } finally {
        removeInside(jail, basename(privateDir));
      }
    },
  };
}
