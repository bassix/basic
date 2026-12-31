// Execution of fixed, read-only commands (R-51-07, R-51-09, R-51-15): no shell, fixed arguments, time limit,
// minimal environment without tokens. Every call is counted so tests can check the process allowlist.
import { spawn } from "node:child_process";

export const processLog = [];

const ALLOWED = new Set(["git", "bash"]);

export function minimalEnv(extra = {}) {
  return { PATH: process.env.PATH || "/usr/bin:/bin", LANG: "C", LC_ALL: "C", GIT_OPTIONAL_LOCKS: "0", GIT_TERMINAL_PROMPT: "0", ...extra };
}

// After SIGTERM to the process group, SIGKILL follows after this period.
const KILL_GRACE_MS = 1000;

// Registry of all running process groups (review #14, round 7): on shutdown the service waits for them and ends
// leftovers last, synchronously with SIGKILL, also on the exit event.
const activeGroups = new Map();

export function activeGroupCount() {
  return activeGroups.size;
}

export function whenGroupsClosed() {
  return Promise.all([...activeGroups.values()]);
}

export function killAllGroups() {
  for (const pid of activeGroups.keys()) {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // Group already empty.
    }
  }
}

function failure(command, code, exitCode = null) {
  // stderr stays internal: it may contain host paths.
  return Object.assign(new Error(`${command} failed (${code})`), { code, exitCode, expose: true });
}

// runFixed starts the command as its own process group (review #14, round 5): time limit, abort signal and oversized
// output end the whole group including child processes (SIGTERM, SIGKILL after 1 s); when the command itself ends,
// leftover child processes are ended immediately. So nothing keeps working after a call has ended.
export function runFixed(command, args, { cwd, timeoutMs = 5000, env = minimalEnv(), maxBuffer = 1024 * 1024, signal } = {}) {
  if (!ALLOWED.has(command)) return Promise.reject(Object.assign(new Error(`Command not allowed: ${command}`), { code: "FORBIDDEN", expose: true }));
  if (signal?.aborted) return Promise.reject(failure(command, "TIMEOUT"));
  processLog.push({ command, args: [...args] });
  return new Promise((resolvePromise, reject) => {
    const child = spawn(command, args, { cwd, env, stdio: ["ignore", "pipe", "ignore"], detached: true, windowsHide: true });
    let closed = () => {};
    if (child.pid) activeGroups.set(child.pid, new Promise((resolve) => (closed = resolve)));
    const release = () => {
      activeGroups.delete(child.pid);
      closed();
    };
    const chunks = [];
    let size = 0;
    let reason = null;
    let settled = false;
    let grace = null;
    const killGroup = (name) => {
      try {
        process.kill(-child.pid, name);
      } catch {
        // Group already empty.
      }
    };
    const stop = (why) => {
      if (reason) return;
      reason = why;
      killGroup("SIGTERM");
      grace = setTimeout(() => killGroup("SIGKILL"), KILL_GRACE_MS);
      grace.unref?.();
    };
    const timer = setTimeout(() => stop("TIMEOUT"), timeoutMs);
    const onAbort = () => stop("TIMEOUT");
    signal?.addEventListener?.("abort", onAbort, { once: true });
    const finish = (error, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      signal?.removeEventListener?.("abort", onAbort);
      if (error) reject(error);
      else resolvePromise(value);
    };
    child.stdout.on("data", (chunk) => {
      size += chunk.length;
      if (size > maxBuffer) stop("TOO_LARGE");
      else chunks.push(chunk);
    });
    // When the command ends, its leftover child processes end too (they would otherwise hold the output open).
    child.on("exit", () => killGroup("SIGKILL"));
    child.on("error", (error) => {
      clearTimeout(grace);
      release();
      finish(failure(command, error.code === "ENOENT" ? "MISSING" : "EXIT"));
    });
    child.on("close", (code) => {
      clearTimeout(grace);
      release();
      if (reason) finish(failure(command, reason));
      else if (code !== 0) finish(failure(command, "EXIT", code));
      else finish(null, Buffer.concat(chunks).toString());
    });
  });
}
