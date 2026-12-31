// Shared fixtures of the workbench tests: a runner with stub issue check, worktrees and process start.
import { after } from "node:test";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createRedactor } from "../../redact.mjs";
import { createTaskRunner } from "../../workbench/tasks.mjs";
import { SnapshotStore } from "../../store.mjs";

const resources = [];
after(async () => {
  for (const { runner, store, dataDir } of resources) {
    await runner.shutdown();
    store.close();
    rmSync(dataDir, { recursive: true, force: true });
  }
});

export const CANARY = "CANARY-WORK-TOKEN-" + "7f3a9c";
export const ok = { issue: 70, title: "Fix the hero", prompt: "Change the title.", agent: "ollama" };

// harness: `hold` keeps a run going until release(); `worktree` replaces the worktree creation (e.g. a deferred one);
// `changedFiles` and `lines` replace the status read and the line count; `sampleMs` is the count interval while a task
// runs; `pull` is the pull request function (none: 503).
export function harness({ issue = "open", hold = false, worktree = null, changedFiles = null, lines = null, sampleMs = 15000, pull = null, secrets = [] } = {}) {
  const dataDir = mkdtempSync(join(tmpdir(), "mcr-tasks-"));
  const calls = { worktrees: [], processes: [] };
  const store = new SnapshotStore(dataDir, { secrets });
  store.load();
  let release;
  const runner = createTaskRunner({
    store,
    root: "/repo",
    issueState: async () => issue,
    worktrees: { create: worktree ?? (async (id, branch) => calls.worktrees.push({ id, branch })), changedFiles: changedFiles ?? (async () => [{ status: "M", path: "README.md" }]), lines: lines ?? (async () => ({ product: 12, tests: 30, docs: 4 })), diff: async () => `--- a/README.md\n+++ b/README.md\n+token ghp_${"e".repeat(30)}\n` },
    startProcess: (spec) => {
      calls.processes.push(spec);
      let cancel;
      const done = new Promise((resolve) => {
        release = (result) => resolve({ code: 0, reason: null, output: `done ${CANARY} ghp_${"a".repeat(30)}`, bytes: 10, ...result });
        cancel = () => release({ code: null, reason: "cancelled" });
        if (!hold) release();
      });
      return { done, cancel, output: () => `live ghp_${"c".repeat(30)}` };
    },
    redact: createRedactor({ root: "/repo", home: "/home/x" }),
    pullRequest: pull,
    sampleMs,
    makeId: () => "abcd1234",
  });
  resources.push({ runner, store, dataDir });
  return { runner, store, calls, dataDir, release: (result) => release(result) };
}
