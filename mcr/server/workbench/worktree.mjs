// Worktree and branch of a task (R-54-03): fixed `git` argument lists without a shell, below .cache/worktrees of the
// project root. The base is origin/develop, fetched first when the network allows it. Inside a task worktree Git reads
// attributes only from the trusted base commit and runs no hooks (git-safe.mjs, Git 2.42 or newer).
import { execFile, spawn } from "node:child_process";
import { join } from "node:path";
import { fileKind } from "../metrics/gitea.mjs";
import { baseOf, safeArgs } from "./git-safe.mjs";

const GIT_ENV_NAMES = ["PATH", "HOME", "SSH_AUTH_SOCK"];
// Below the redaction budget of 256 KiB (redact.mjs), counted in bytes, so the notice and multibyte text still fit.
const MAX_DIFF_BYTES = 200 * 1024;

// boundDiff cuts a diff to at most MAX_DIFF_BYTES bytes and says so; a character split by the cut becomes U+FFFD.
export function boundDiff(text) {
  const bytes = Buffer.from(text, "utf8");
  return bytes.length > MAX_DIFF_BYTES ? `${bytes.subarray(0, MAX_DIFF_BYTES).toString("utf8")}\n[diff cut at 200 KiB]\n` : text;
}

export const worktreeOf = (id) => join(".cache", "worktrees", `wb-${id}`);

// slugOf turns a title into a branch name part: lowercase a-z0-9 and hyphens, at most 40 characters.
export function slugOf(title) {
  return (
    title
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 40)
      .replace(/-+$/, "") || "task"
  );
}

// parseStatus reads `git status --porcelain=v1 -z` into [{ status, path }]; a rename keeps the new path.
export function parseStatus(text) {
  const files = [];
  const parts = text.split("\0");
  for (let i = 0; i < parts.length; i++) {
    const entry = parts[i];
    if (entry.length < 4) continue;
    files.push({ status: entry.slice(0, 2).trim(), path: entry.slice(3) });
    if (entry[0] === "R" || entry[0] === "C") i++;
  }
  return files;
}

// readBounded runs git and keeps at most `limit` bytes of its output; it stops the process once the limit is passed, so
// a diff of any size yields a preview instead of an overflow.
function readBounded(args, { cwd, env, limit, timeout }) {
  return new Promise((resolve, reject) => {
    const child = spawn("git", args, { cwd, env, stdio: ["ignore", "pipe", "ignore"] });
    const chunks = [];
    let size = 0;
    let cut = false;
    const timer = setTimeout(() => child.kill("SIGKILL"), timeout);
    child.stdout.on("data", (chunk) => {
      if (cut) return;
      chunks.push(chunk);
      size += chunk.length;
      if (size > limit) {
        cut = true;
        child.kill("SIGTERM");
      }
    });
    child.on("error", () => reject(Object.assign(new Error("git failed"), { code: "GIT", expose: true })));
    child.on("close", (code) => {
      clearTimeout(timer);
      if (code !== 0 && !cut) return reject(Object.assign(new Error("git failed"), { code: "GIT", expose: true }));
      resolve(Buffer.concat(chunks).subarray(0, limit + 1).toString("utf8"));
    });
  });
}

// countLines sums the added lines of `git diff --numstat` per kind of file (product, tests, docs), with the rule of
// the guideline (metrics/gitea.mjs); binary files ("-") count no lines.
export function countLines(numstat) {
  const lines = { product: 0, tests: 0, docs: 0 };
  for (const entry of numstat.split("\n")) {
    const [added, , path] = entry.split("\t");
    if (path && /^\d+$/.test(added)) lines[fileKind(path)] += Number(added);
  }
  return lines;
}

export function createWorktrees({ root, env = process.env, run = execFile }) {
  const gitEnv = { ...Object.fromEntries(GIT_ENV_NAMES.filter((name) => env[name]).map((name) => [name, env[name]])), LANG: "C", GIT_TERMINAL_PROMPT: "0" };
  const git = (args, cwd = root, timeout = 60000) =>
    new Promise((resolve, reject) => {
      run("git", args, { cwd, env: gitEnv, timeout, maxBuffer: 1024 * 1024 }, (error, stdout) => (error ? reject(Object.assign(new Error("git failed"), { code: "GIT", expose: true })) : resolve(String(stdout))));
    });
  return {
    async create(id, branch) {
      // An unreachable remote is no reason to refuse the task; the local origin/develop is the base then.
      await git(["fetch", "--quiet", "origin", "develop"], root, 30000).catch(() => {});
      await git(["worktree", "add", "--quiet", "-b", branch, worktreeOf(id), "origin/develop"]);
      try {
        await new Promise((resolve, reject) => {
          run("bash", ["bin/agent-setup.sh"], { cwd: join(root, worktreeOf(id)), env: gitEnv, timeout: 10000 }, (error) =>
            error ? reject(Object.assign(new Error("Local agent setup failed"), { code: "GIT", expose: true })) : resolve(),
          );
        });
      } catch (error) {
        await git(["worktree", "remove", "--force", worktreeOf(id)]).catch(() => {});
        await git(["branch", "-D", branch]).catch(() => {});
        throw error;
      }
    },
    async changedFiles(id) {
      const cwd = join(root, worktreeOf(id));
      const safe = safeArgs(await baseOf(git, cwd));
      return parseStatus(await git([...safe, "status", "--porcelain=v1", "-z", "--untracked-files=all"], cwd, 10000));
    },
    // diff shows every change against the base, new files included (intent-to-add touches only the worktree's own
    // index); no external diff driver, text conversion or agent-written attribute applies; read as a bounded stream.
    async diff(id) {
      const cwd = join(root, worktreeOf(id));
      const safe = safeArgs(await baseOf(git, cwd));
      await git([...safe, "add", "--all", "--intent-to-add"], cwd, 10000);
      return boundDiff(await readBounded([...safe, "diff", "--no-color", "--no-ext-diff", "--no-textconv", "HEAD"], { cwd, env: gitEnv, limit: MAX_DIFF_BYTES, timeout: 10000 }));
    },
    // lines counts the added lines against the base, new files included (also while the agent runs).
    async lines(id) {
      const cwd = join(root, worktreeOf(id));
      const safe = safeArgs(await baseOf(git, cwd));
      await git([...safe, "add", "--all", "--intent-to-add"], cwd, 10000);
      return countLines(await git([...safe, "diff", "--numstat", "--no-ext-diff", "--no-textconv", "HEAD"], cwd, 10000));
    },
  };
}
