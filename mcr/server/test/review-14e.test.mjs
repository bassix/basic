// Tests for the findings from review round 6 of PR #14: shutting down aborts running readers and waits until their
// process groups have ended; the minimum gap for manual refresh also applies to the last automatic cycle.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { activeGroupCount, runFixed } from "../adapters/run-fixed.mjs";
import { Collector } from "../collector.mjs";
import { SnapshotStore } from "../store.mjs";
import { startService, stopService } from "./helpers/free-port.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const dirs = [];
const temp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});
// Use PIDs only for observation. Stop readers through their owner even on test failure.
const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};
const delay = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
async function waitFor(check, maxMs = 5000) {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    if (check()) return true;
    await delay(25);
  }
  return check();
}

// slowScript: Bash script with a child process whose PID is in pidFile; runs until it is ended.
function slowScript(file = join(temp("mcr-proc-"), "s.sh")) {
  const dir = dirname(file);
  const pidFile = join(dir, "pid");
  // Reap the child on group SIGTERM before Bash exits. Otherwise its orphan PID can outlive stdout.
  writeFileSync(file, `sleep 30 &
child=$!
trap 'wait "$child"' TERM
echo "$child" > "${pidFile}"
wait "$child"
`);
  const childPid = () => Number(readFileSync(pidFile, "utf8").trim());
  return { file, pidFile, childPid };
}

describe("Shutdown aborts readers and waits for their processes (R-51-03, R-51-09, review #14 round 6)", () => {
  test("collector.stop(): running reader is aborted, its child process has ended before stop() returns", async (t) => {
    const { file, pidFile, childPid } = slowScript();
    const adapter = { id: "git", run: ({ signal }) => runFixed("bash", [file], { timeoutMs: 60_000, signal }).then(() => ({ data: {} })) };
    const store = new SnapshotStore(temp("mcr-var-"));
    store.load();
    const collector = new Collector({ adapters: [adapter], store, intervalS: 30, timeouts: { git: 60_000 } });
    t.after(() => collector.stop());
    const cycle = collector.runCycle("start");
    assert.equal(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== ""), true);
    const pid = childPid();
    assert.equal(alive(pid), true);
    const clean = await collector.stop();
    assert.equal(clean, true, "all readers ended");
    assert.equal(alive(pid), false, "child process lives on after stop()");
    await cycle;
    assert.equal(collector.inflight.size, 0);
  });

  test("after stop() neither a cycle nor a fetch starts", async () => {
    let calls = 0;
    const adapter = { id: "git", run: async () => ((calls += 1), { data: {} }) };
    const store = new SnapshotStore(temp("mcr-var-"));
    store.load();
    const collector = new Collector({ adapters: [adapter], store, intervalS: 30 });
    await collector.stop();
    await collector.runCycle("manual");
    assert.equal(calls, 0);
  });

  test("ending the service with SIGTERM: hanging statistics child process ends with the service", async () => {
    const project = temp("mcr-project-");
    // Project with a statistics script that hangs; a Git repository is not needed (the Git reader only reports an error).
    const bin = join(project, "bin");
    mkdirSync(bin);
    const { pidFile, childPid } = slowScript(join(bin, "ai-log-stats.sh"));
    const dataDir = temp("mcr-var-");
    const deadline = Date.now() + 10_000;
    const { child: service, exited } = await startService((port) => spawn(process.execPath, [join(here, "..", "main.mjs")], {
      env: { ...process.env, MCR_PROJECT_ROOT: project, MCR_DATA_DIR: dataDir, MCR_BIND: "127.0.0.1", MCR_PORT: String(port), MCR_GITEA_TOKEN: "" },
      stdio: ["ignore", "pipe", "pipe"],
    }), deadline);
    let pid;
    try {
      assert.equal(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== "", deadline - Date.now()), true, "statistics started");
      pid = childPid();
      assert.equal(alive(pid), true);
    } finally {
      await stopService(service, exited);
    }
    assert.equal(alive(pid), false, "child process survives the service");
  });
});


describe("Minimum gap also to the automatic cycle (R-51-03, review #14 round 6)", () => {
  test("1 ms after a tick cycle refresh() is rejected, accepted 5 s afterwards", async () => {
    const T0 = Date.UTC(2026, 9, 25, 12, 0, 0);
    const time = { t: T0 };
    let calls = 0;
    const adapter = { id: "git", run: async () => ((calls += 1), { data: { head: "a1" } }) };
    const store = new SnapshotStore(temp("mcr-var-"));
    store.load();
    const collector = new Collector({ adapters: [adapter], store, intervalS: 30, clock: () => new Date(time.t) });
    collector.nextCycleAt = T0;
    await collector.tick();
    assert.equal(calls, 1, "tick cycle ran");
    time.t = T0 + 1;
    const early = collector.refresh();
    assert.equal(early.accepted, false);
    assert.equal(early.retry_after_ms, 4999);
    await collector.whenIdle();
    assert.equal(calls, 1, "no forced second fetch");
    time.t = T0 + 5000;
    const later = collector.refresh();
    assert.equal(later.accepted, true);
    await later.done;
    assert.equal(calls, 2);
  });
});

describe("Shutdown during a running cycle (R-51-03, R-51-09, review #14 round 7)", () => {
  function collectorWith(adapters) {
    const store = new SnapshotStore(temp("mcr-var-"));
    store.load();
    return new Collector({ adapters, store, intervalS: 30, timeouts: { git: 60_000, stats: 60_000 } });
  }

  test("stop() before the background statistics start: they never start, stop() waits for the cycle", async (t) => {
    const { file, pidFile, childPid } = slowScript();
    const git = { id: "git", run: ({ signal }) => runFixed("bash", [file], { timeoutMs: 60_000, signal }).then(() => ({ data: {} })) };
    let statsCalls = 0;
    const stats = { id: "stats", outsideBudget: true, run: async () => ((statsCalls += 1), { data: {} }) };
    const collector = collectorWith([git, stats]);
    t.after(() => collector.stop());
    const cycle = collector.runCycle("start");
    assert.equal(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== ""), true);
    const pid = childPid();
    const clean = await collector.stop();
    assert.equal(clean, true);
    assert.equal(collector.busy(), false, "stop() returns only when the cycle has ended");
    assert.equal(statsCalls, 0, "no reader start after shutdown began");
    assert.equal(alive(pid), false);
    await cycle;
    assert.equal(statsCalls, 0);
  });

  test("already running background statistics are aborted and awaited", async (t) => {
    const { file, pidFile, childPid } = slowScript();
    const git = { id: "git", run: async () => ({ data: {} }) };
    const stats = { id: "stats", outsideBudget: true, run: ({ signal }) => runFixed("bash", [file], { timeoutMs: 60_000, signal }).then(() => ({ data: {} })) };
    const collector = collectorWith([git, stats]);
    t.after(() => collector.stop());
    await collector.runCycle("start");
    assert.equal(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== ""), true);
    const pid = childPid();
    assert.equal(collector.background.size, 1);
    assert.equal(await collector.stop(), true);
    assert.equal(collector.background.size, 0);
    assert.equal(alive(pid), false);
  });

  async function runningStatistics(t, script) {
    const dir = temp("mcr-stats-");
    const pidFile = join(dir, "pid");
    const stats = {
      id: "stats", outsideBudget: true,
      run: ({ signal }) => runFixed("bash", ["-c", script], { cwd: dir, signal, timeoutMs: 60_000 }),
    };
    const collector = collectorWith([stats]);
    t.after(() => collector.stop());
    await collector.runCycle("start");
    assert.equal(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== ""), true);
    const pid = Number(readFileSync(pidFile, "utf8"));
    assert.ok(Number.isSafeInteger(pid) && pid > 1);
    assert.equal(alive(pid), true);
    return { collector, pid };
  }

  test("stop() returns only after a statistics process ignoring TERM has ended", async (t) => {
    // exec keeps the PID and ignored TERM disposition. Node must reap this process itself.
    const script = 'trap "" TERM; echo "$$" > pid; exec sleep 30';
    const { collector, pid } = await runningStatistics(t, script);
    assert.equal(await collector.stop(), true);
    assert.equal(alive(pid), false, "TERM-resistant process still alive when stop returned");
  });

  test("stop() drains a statistics group when Bash exits without reaping its child", async (t) => {
    // The child holds stdout open and ignores group TERM. Only Bash exits on TERM.
    const script = `sh -c 'trap "" TERM; echo "$$" > pid; exec sleep 30' &
wait`;
    const { collector, pid } = await runningStatistics(t, script);
    assert.equal(activeGroupCount(), 1);
    assert.equal(await collector.stop(), true);
    assert.equal(activeGroupCount(), 0, "the inherited stdout pipe must already be closed");
    // The OS may still be removing the orphan's PID after the pipe closes.
    assert.equal(await waitFor(() => !alive(pid)), true);
  });

  test("control for reader start: runSource after stop() does not call the adapter", async () => {
    let calls = 0;
    const git = { id: "git", run: async () => ((calls += 1), { data: {} }) };
    const collector = collectorWith([git]);
    await collector.stop();
    await collector.runSource(git, new Date(), true);
    collector.startBackground(git, new Date(), true);
    assert.equal(calls, 0);
    assert.equal(collector.busy(), false);
  });
});

describe("Git reader waits for all its processes (R-51-09, diff check before round 8)", () => {
  test("abort with a sibling that ignores SIGTERM: run ends only when that one has ended too", async () => {
    const { execFileSync } = await import("node:child_process");
    const { createGitAdapter } = await import("../adapters/git.mjs");
    const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
    delete env.GIT_DIR;
    delete env.GIT_WORK_TREE;
    const root = temp("mcr-gitsib-");
    execFileSync("git", ["init", "-q"], { cwd: root, env });
    writeFileSync(join(root, "a.txt"), "a\n");
    execFileSync("git", ["add", "a.txt"], { cwd: root, env });
    execFileSync("git", ["commit", "-qm", "a"], { cwd: root, env });
    // Fake git ahead of the real one in PATH: status ignores SIGTERM (only SIGKILL after 1 s ends it), log hangs normally.
    const fakeBin = temp("mcr-fakegit-");
    const pidFile = join(fakeBin, "status.pid");
    writeFileSync(
      join(fakeBin, "git"),
      `#!/bin/bash\nfor a in "$@"; do case "$a" in\n  rev-parse) echo 0000000000000000000000000000000000000000; exit 0;;\n  status) trap '' TERM; echo $$ > "${pidFile}"; exec sleep 30;;\n  log) exec sleep 30;;\n  symbolic-ref) echo main; exit 0;;\nesac; done\nexit 0\n`,
      { mode: 0o755 },
    );
    const savedPath = process.env.PATH;
    process.env.PATH = `${fakeBin}:${savedPath}`;
    const controller = new AbortController();
    let running;
    try {
      running = createGitAdapter({ root, tmpDir: temp("mcr-gittmp-") }).run({ signal: controller.signal });
      assert.equal(await waitFor(() => existsSync(pidFile) && readFileSync(pidFile, "utf8").trim() !== ""), true);
      const pid = Number(readFileSync(pidFile, "utf8").trim());
      controller.abort();
      await assert.rejects(running, (error) => error.code === "TIMEOUT");
      assert.equal(alive(pid), false, "status process is still alive although run has already ended");
    } finally {
      process.env.PATH = savedPath;
      controller.abort();
      await running?.catch(() => {});
    }
  });

  test("refresh() during shutdown is not accepted", async () => {
    const store = new SnapshotStore(temp("mcr-var-"));
    store.load();
    const collector = new Collector({ adapters: [{ id: "git", run: async () => ({ data: {} }) }], store, intervalS: 30 });
    await collector.stop();
    const result = collector.refresh();
    assert.equal(result.accepted, false);
    assert.equal(result.stopping, true);
    assert.equal(result.done, undefined);
  });
});
