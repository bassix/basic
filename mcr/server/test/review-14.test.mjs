// Tests for the findings from review round 1 of PR #14: path limits across parent directories, sanitized errors,
// invalid request target, restart with a failing source, visible retention limits, Gitea in the registry and
// the real statistics adapter (signature change, error, retry).
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer, request } from "node:http";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAiLog } from "../adapters/ailog.mjs";
import { createPlanAdapter } from "../adapters/plan.mjs";
import { createStatsAdapter } from "../adapters/stats.mjs";
import { readLimited } from "../adapters/files.mjs";
import { Collector } from "../collector.mjs";
import { loadConfig } from "../config.mjs";
import { createHandler, guarded } from "../http.mjs";
import { createService } from "../main.mjs";
import { retentionNotices } from "../snapshot.mjs";
import { SnapshotStore } from "../store.mjs";

const dirs = [];
const temp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
after(() => {
  for (const dir of dirs) rmSync(dir, { recursive: true, force: true });
});

describe("Path limits across linked parent directories", () => {
  test("a linked ai-log outside the root is rejected", async () => {
    const outside = temp("mcr-outside-");
    writeFileSync(join(outside, "x.md"), "# 2026-10-24 10:00:00 CEST · adam → codex\n\n```yaml\nsession: s\nevent: prompt\n```\n");
    const root = temp("mcr-root-");
    symlinkSync(outside, join(root, "ai-log"));
    await assert.rejects(() => readAiLog({ root }), (error) => error.code === "FORBIDDEN" && !error.message.includes(outside));
  });

  test("a linked plan outside the root is rejected without reading the foreign content", () => {
    const outside = temp("mcr-outside-plan-");
    writeFileSync(join(outside, "README.md"), "## Sprints\n\n| a | b | c |\n|---|---|---|\n| 1 | secret | `10-x/11-y.md` |\n");
    const root = temp("mcr-root-plan-");
    symlinkSync(outside, join(root, "plan"));
    assert.throws(() => readLimited(root, "plan/README.md", 1024), (error) => error.code === "FORBIDDEN");
  });

  test("a linked bin outside the root does not run a foreign script", async () => {
    const outside = temp("mcr-outside-bin-");
    writeFileSync(join(outside, "ai-log-stats.sh"), "#!/bin/bash\necho fremd\n");
    chmodSync(join(outside, "ai-log-stats.sh"), 0o755);
    const root = temp("mcr-root-bin-");
    symlinkSync(outside, join(root, "bin"));
    const adapter = createStatsAdapter({ root, tmpDir: temp("mcr-tmp-") });
    await assert.rejects(() => adapter.run({ dependency: { signature: "s1" } }), (error) => error.code === "FORBIDDEN");
  });
});

describe("Sanitized errors", () => {
  test("an overlong document path produces a note without an absolute path", async () => {
    const root = temp("mcr-plan-long-");
    mkdirSync(join(root, "plan"));
    const long = `${"a".repeat(300)}`;
    writeFileSync(join(root, "plan", "README.md"), `## Sprints\n\n| Sprint | Goal | Backlog |\n|---|---|---|\n| 1 | x | \`10-x/10-${long}.md\` |\n`);
    const result = await createPlanAdapter({ root }).run();
    const text = JSON.stringify(result);
    assert.ok(!text.includes(root), "no project root in the result");
  });
});

describe("Invalid request target", () => {
  test("GET with an unparseable target yields 400, the service stays reachable", async () => {
    const collector = { refresh: () => ({ accepted: false }), view: () => ({ snapshot: null, freshness: { cycle: 0, sources: [] } }), health: () => ({ cycle: 0 }), store: { eventsAfter: () => [], current: null } };
    // Bind the server first, then register the handler with the real port so the host check passes.
    const server = createServer();
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const port = server.address().port;
    server.on("request", guarded(createHandler({ collector, frontendDir: temp("mcr-front-"), port })));
    // The target is sent raw; the Node parser lets "http://[" through, new URL throws.
    const status = await new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "http://[", method: "GET", headers: { Host: `127.0.0.1:${port}` } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    assert.ok([400].includes(status), `Status ${status}`);
    const health = await new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path: "/api/health", headers: { Host: `127.0.0.1:${port}` } }, (res) => {
        res.resume();
        resolve(res.statusCode);
      });
      req.on("error", reject);
      req.end();
    });
    assert.equal(health, 200);
    await new Promise((resolve) => server.close(resolve));
  });
});

describe("Restart with a failing source (R-51-04, R-51-05)", () => {
  test("the last state stays visible with its data age and is not replaced by null", async () => {
    const dir = temp("mcr-restart-fail-");
    let fail = false;
    const adapter = { id: "git", run: async () => (fail ? Promise.reject(Object.assign(new Error("broken"), { code: "EXIT", expose: true })) : { data: { head: "abc" } }) };
    const T0 = Date.UTC(2026, 9, 24, 12, 0, 0);
    const first = new SnapshotStore(dir);
    first.load();
    await new Collector({ adapters: [adapter], store: first, intervalS: 30, clock: () => new Date(T0) }).runCycle("start");
    fail = true;
    const second = new SnapshotStore(dir);
    second.load();
    const collector = new Collector({ adapters: [adapter], store: second, intervalS: 30, clock: () => new Date(T0 + 120000) });
    await collector.runCycle("start");
    const { snapshot, freshness } = collector.view();
    assert.deepEqual(snapshot.local, { head: "abc" });
    const git = freshness.sources.find((source) => source.id === "git");
    assert.equal(git.status, "stale");
    assert.equal(git.last_success_at, new Date(T0).toISOString());
    assert.equal(git.age_s, 120);
    assert.equal(git.error.code, "EXIT");
  });
});

describe("Visible retention limits (E-50-5)", () => {
  test("without truncation notices is empty, after truncation notes appear", () => {
    assert.deepEqual(retentionNotices({ revisions_removed: 0, events_rotated_total: 0, oldest_revision: 1 }), []);
    const notices = retentionNotices({ revisions_removed: 4, events_rotated_total: 7, oldest_revision: 5 });
    assert.equal(notices.length, 2);
    assert.match(notices[0].text, /older revisions removed/);
    assert.match(notices[1].text, /older events removed/);
    // Fixed texts: other numbers yield the same notes (no revision loop).
    assert.deepEqual(retentionNotices({ revisions_removed: 9, events_rotated_total: 70, oldest_revision: 10 }), notices);
  });

  test("storage reports removed revisions, the snapshot carries them in notices", async () => {
    const dir = temp("mcr-retention-");
    const store = new SnapshotStore(dir, { maxRevisions: 2 });
    store.load();
    let n = 0;
    // A registered source (git) so the content, and with it the revision, changes per cycle.
    const adapter = { id: "git", run: async () => ({ data: { head: `h${(n += 1)}` } }) };
    const collector = new Collector({ adapters: [adapter], store, intervalS: 30, clock: () => new Date(Date.UTC(2026, 9, 24)) });
    for (let i = 0; i < 4; i += 1) await collector.runCycle("start");
    assert.ok(store.current.notices.some((notice) => notice.id === "retention-revisions"));
  });
});

describe("Gitea in the source registry until package 52 (AK-51-01)", () => {
  test("without a read token gitea appears as unavailable with a reason in snapshot and freshness", async () => {
    const root = temp("mcr-svc-");
    execFileSync("git", ["init", "-q"], { cwd: root });
    const config = loadConfig({ env: { MCR_PROJECT_ROOT: root, MCR_DATA_DIR: temp("mcr-svc-var-"), PATH: process.env.PATH } });
    const { collector, store } = createService(config);
    try {
      await collector.runCycle("start");
      await collector.whenIdle();
      const gitea = collector.view().freshness.sources.find((source) => source.id === "gitea");
      assert.equal(gitea.status, "unavailable");
      assert.match(gitea.unavailable_reason, /read token/);
      assert.deepEqual(
        { git: collector.timeouts.git, ailog: collector.timeouts.ailog, stats: collector.timeouts.stats, gitea: collector.timeouts.gitea },
        { git: 15000, ailog: 20000, stats: 120000, gitea: 18000 },
      );
      assert.equal(collector.states.get("git").timeoutMs, 15000);
      assert.equal(collector.states.get("stats").intervalS, 300);
      assert.equal(collector.states.get("stats").timeoutMs, 120000);
    } finally {
      await collector.stop();
      store.close();
    }
  });
});

describe("Statistics adapter with a real script (R-51-09)", () => {
  function project(script) {
    const root = temp("mcr-stats-");
    mkdirSync(join(root, "bin"));
    writeFileSync(join(root, "bin", "ai-log-stats.sh"), script);
    return root;
  }

  test("statistics keep the day store under the checked working directory", async () => {
    const root = project('echo "$AI_LOG_STATS_ROOT"\n');
    const tmpDir = temp("mcr-tmp-");
    const adapter = createStatsAdapter({ root, tmpDir });
    assert.equal((await adapter.run()).data.lines[0], realpathSync(tmpDir));
  });

  test("same signature confirms the result without a new run, new signature recomputes", async () => {
    const counter = join(temp("mcr-counter-"), "n");
    writeFileSync(counter, "0");
    const root = project(`n=$(cat "${counter}"); n=$((n+1)); echo "$n" > "${counter}"; echo "Run $n"\n`);
    const adapter = createStatsAdapter({ root, tmpDir: temp("mcr-tmp-") });
    assert.deepEqual((await adapter.run({ dependency: { signature: "a" } })).data.lines.slice(0, 1), ["Run 1"]);
    assert.deepEqual((await adapter.run({ dependency: { signature: "a" } })).data.lines.slice(0, 1), ["Run 1"]);
    assert.deepEqual((await adapter.run({ dependency: { signature: "b" } })).data.lines.slice(0, 1), ["Run 2"]);
  });

  test("if the computation fails after a signature change, the old result is not confirmed; the retry takes over on success", async () => {
    const flag = join(temp("mcr-flag-"), "fail");
    const root = project(`if [ -f "${flag}" ]; then exit 3; fi; echo "ok $1"\n`);
    const adapter = createStatsAdapter({ root, tmpDir: temp("mcr-tmp-") });
    await adapter.run({ dependency: { signature: "a" } });
    writeFileSync(flag, "1");
    await assert.rejects(() => adapter.run({ dependency: { signature: "b" } }), (error) => error.code === "EXIT");
    await assert.rejects(() => adapter.run({ dependency: { signature: "b" } }), (error) => error.code === "EXIT", "no confirming of the old result for the new signature");
    rmSync(flag);
    const retried = await adapter.run({ dependency: { signature: "b" } });
    assert.deepEqual(retried.data.lines.slice(0, 1), ["ok --no-gitea"]);
  });

  test("the script receives no tokens and TMPDIR points into the MCR storage", async () => {
    const tmp = temp("mcr-tmp-");
    const root = project('echo "token=${GITEA_TOKEN:-empty} codex=${GITEA_TOKEN_CODEX:-empty} tmp=$TMPDIR"\n');
    process.env.GITEA_TOKEN = "CANARY-ENV-TOKEN";
    try {
      const result = await createStatsAdapter({ root, tmpDir: tmp }).run({ dependency: { signature: "x" } });
      // TMPDIR is the real path of the checked working directory (no route through a link, pre-review for round 5).
      assert.equal(result.data.lines[0], `token=empty codex=empty tmp=${realpathSync(tmp)}`);
    } finally {
      delete process.env.GITEA_TOKEN;
    }
  });
});
