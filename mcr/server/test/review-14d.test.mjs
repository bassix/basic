// Tests for the findings from review round 5 of PR #14: time limit and abort end the whole process tree;
// the per-second evaluation publishes `stale`, even while a slow reader keeps the cycle open.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { runFixed } from "../adapters/run-fixed.mjs";
import { Collector } from "../collector.mjs";
import { createHandler } from "../http.mjs";
import { SnapshotStore } from "../store.mjs";

const dirs = [];
const temp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
const pids = [];
after(() => {
  for (const pid of pids) {
    try {
      process.kill(pid, "SIGKILL");
    } catch {}
  }
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

const alive = (pid) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

// gone waits at most maxMs for the process to disappear (zombies count as ended as soon as kill 0 fails).
async function gone(pid, maxMs = 3000) {
  const end = Date.now() + maxMs;
  while (Date.now() < end) {
    if (!alive(pid)) return true;
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return !alive(pid);
}

// script creates a Bash script that writes the PID of a child process to pidFile.
function script(body) {
  const dir = temp("mcr-proc-");
  const file = join(dir, "s.sh");
  const pidFile = join(dir, "pid");
  writeFileSync(file, body.replaceAll("PIDFILE", pidFile));
  const childPid = () => {
    const pid = Number(readFileSync(pidFile, "utf8").trim());
    pids.push(pid);
    return pid;
  };
  return { file, childPid };
}

describe("Process tree is ended (R-51-09, R-51-03, review #14 round 5)", () => {
  test("time limit also ends the child process that keeps the output open", async () => {
    const { file, childPid } = script("sleep 30 &\necho $! > PIDFILE\nwait\n");
    const started = Date.now();
    await assert.rejects(runFixed("bash", [file], { timeoutMs: 300 }), (error) => error.code === "TIMEOUT");
    assert.ok(Date.now() - started < 2500, "time limit plus grace period");
    assert.equal(await gone(childPid()), true, "sleep lives on after the time limit");
  });

  test("child process without output that ignores SIGTERM: SIGKILL after the grace period", async () => {
    const { file, childPid } = script("trap '' TERM\n(trap '' TERM; exec sleep 30) >/dev/null 2>&1 &\necho $! > PIDFILE\nwait\n");
    await assert.rejects(runFixed("bash", [file], { timeoutMs: 300 }), (error) => error.code === "TIMEOUT");
    assert.equal(await gone(childPid()), true);
  });

  test("abort signal ends the process tree", async () => {
    const { file, childPid } = script("sleep 30 &\necho $! > PIDFILE\nwait\n");
    const controller = new AbortController();
    const running = runFixed("bash", [file], { timeoutMs: 20000, signal: controller.signal });
    await new Promise((resolve) => setTimeout(resolve, 300));
    controller.abort();
    await assert.rejects(running, (error) => error.code === "TIMEOUT");
    assert.equal(await gone(childPid()), true);
  });

  test("command ends normally and leaves a background process behind: it is ended", async () => {
    const { file, childPid } = script("sleep 30 >/dev/null 2>&1 &\necho $! > PIDFILE\necho done\n");
    assert.equal((await runFixed("bash", [file], { timeoutMs: 5000 })).trim(), "done");
    assert.equal(await gone(childPid()), true);
  });

  test("oversized output ends the process tree with TOO_LARGE", async () => {
    const { file, childPid } = script("sleep 30 &\necho $! > PIDFILE\nhead -c 4096 /dev/zero\nwait\n");
    await assert.rejects(runFixed("bash", [file], { timeoutMs: 5000, maxBuffer: 1024 }), (error) => error.code === "TOO_LARGE");
    assert.equal(await gone(childPid()), true);
  });

  test("exit code other than 0 stays EXIT, missing command stays without a process", async () => {
    const { file } = script("exit 3\n");
    await assert.rejects(runFixed("bash", [file]), (error) => error.code === "EXIT" && error.exitCode === 3);
    await assert.rejects(runFixed("rm", ["-rf", "/"]), (error) => error.code === "FORBIDDEN");
  });
});

describe("stale without waiting for the cycle (R-51-05, AK-51-05, review #14 round 5)", () => {
  test("slow reader keeps the cycle open: at 660 s (2 * 30 s + 600 s) stale is published, the ETag changes, no 304", async () => {
    const T0 = Date.UTC(2026, 9, 25, 12, 0, 0);
    const time = { t: T0 };
    let release = null;
    const git = {
      id: "git",
      calls: 0,
      async run() {
        git.calls += 1;
        if (git.calls === 1) return { data: { head: "a1" } };
        // Second fetch hangs until the test releases it (the collector's time limit is raised here).
        await new Promise((resolve) => {
          release = resolve;
        });
        return { data: { head: "a1" } };
      },
    };
    const store = new SnapshotStore(temp("mcr-var-"));
    store.load();
    const collector = new Collector({ adapters: [git], store, intervalS: 30, clock: () => new Date(time.t), timeouts: { git: 600_000 } });
    await collector.runCycle("start");
    collector.nextCycleAt = T0 + 30_000;

    let handler = (_req, res) => res.end();
    const server = createServer((req, res) => handler(req, res));
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    handler = createHandler({ collector, frontendDir: temp("mcr-front-"), port, startedAt: new Date(T0), clock: () => new Date(time.t) });
    const get = (etag) =>
      new Promise((resolve, reject) => {
        const req = request({ host: "127.0.0.1", port, path: "/api/snapshot", headers: { host: `127.0.0.1:${port}`, ...(etag ? { "if-none-match": etag } : {}) } }, (res) => {
          let body = "";
          res.on("data", (chunk) => (body += chunk));
          res.on("end", () => resolve({ status: res.statusCode, etag: res.headers.etag, body: body ? JSON.parse(body) : null }));
        });
        req.on("error", reject);
        req.end();
      });

    try {
      const first = await get();
      assert.equal(first.status, 200);
      assert.equal(first.body.snapshot.sources[0].status, "fresh");

      // Cycle starts at 30 s; the reader hangs.
      time.t = T0 + 30_000;
      const cycle = collector.tick();
      assert.equal(collector.running !== null, true, "cycle running");

      // One second before the stale limit (2 * 30 s + 600 s = 660 s), the source is still fresh.
      time.t = T0 + 659_000;
      await Promise.race([collector.tick(), new Promise((resolve) => setTimeout(resolve, 200))]);
      assert.equal(store.current.sources[0].status, "fresh", "snapshot stays fresh one second before the stale limit");
      assert.equal(collector.view().freshness.sources[0].status, "fresh");

      // Per-second tick during the open cycle: at 660 s data age (2 * 30 s + 600 s) stale must be published immediately.
      // Wait with a bound: a tick that waits for the cycle (the bug) must not make the test hang.
      time.t = T0 + 660_000;
      await Promise.race([collector.tick(), new Promise((resolve) => setTimeout(resolve, 200))]);
      assert.equal(store.current.sources[0].status, "stale", "snapshot reports stale although the cycle is still running");
      const second = await get(first.etag);
      assert.equal(second.status, 200, "conditional fetch must not return 304");
      assert.notEqual(second.etag, first.etag);
      assert.equal(second.body.snapshot.sources[0].status, "stale");
      assert.equal(second.body.freshness.sources[0].status, "stale");

      // A due cycle start while the previous one is running starts no second fetch.
      time.t = T0 + 661_000;
      await Promise.race([collector.tick(), new Promise((resolve) => setTimeout(resolve, 200))]);
      assert.equal(git.calls, 2);

      release();
      await cycle;
      assert.equal(store.current.sources[0].status, "fresh");
    } finally {
      release?.();
      await collector.whenIdle();
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});
