// Tests for the pull request of a workbench task (issue #134, R-54-12): a real commit and push into a local bare
// remote, the Gitea request against a stub, the token only in the Authorization header, and the runner's rules.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFile, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createPullCreator } from "../workbench/pull.mjs";
import { harness, ok } from "./helpers/tasks.mjs";

const TOKEN = "CANARY-PULL-" + "TOKEN-41";
const GITEA = { url: "https://git.example.test", owner: "o", repo: "r" };
const TASK = { id: "pull0001", issue: 134, title: "Fix the hero", agent: "ollama", branch: "feature/wb-pull0001-fix-the-hero", worktree: ".cache/worktrees/wb-pull0001" };
const git = (cwd, ...args) => execFileSync("git", args, { cwd, encoding: "utf8" });

// repository creates a task worktree with one changed file and a local bare remote as origin.
function repository() {
  const root = mkdtempSync(join(tmpdir(), "mcr-wb-pull-"));
  const remote = join(root, "remote.git");
  const dir = join(root, ".cache", "worktrees", "wb-pull0001");
  mkdirSync(dir, { recursive: true });
  git(root, "init", "-q", "--bare", remote);
  git(dir, "init", "-q");
  git(dir, "config", "user.email", "t@t");
  git(dir, "config", "user.name", "t");
  writeFileSync(join(dir, "a.txt"), "old\n");
  git(dir, "add", ".");
  git(dir, "commit", "-qm", "base");
  git(dir, "update-ref", "refs/remotes/origin/develop", "HEAD");
  git(dir, "remote", "add", "origin", remote);
  writeFileSync(join(dir, "a.txt"), "new\n");
  return { root, remote, dir };
}

// gitea answers the lookup by base and head with `existing` (or 404, or `lookupStatus`) and a creation with PR 9, or
// fails the creation `failCreates` times.
function gitea({ existing = null, lookupStatus = null, failCreates = 0 } = {}) {
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push({ url, init });
    if ((init.method ?? "GET") === "GET") {
      if (lookupStatus) return new Response("{}", { status: lookupStatus });
      return existing ? new Response(JSON.stringify(existing), { status: 200 }) : new Response("{}", { status: 404 });
    }
    if (failCreates-- > 0) throw new Error("network down");
    return new Response(JSON.stringify({ number: 9, html_url: "https://git.example.test/o/r/pulls/9" }), { status: 201 });
  };
  return { requests, fetchImpl };
}

describe("Pull request of a task (R-54-12)", () => {
  test("commits the worktree, pushes the branch and opens the PR with the token only in the header", async () => {
    const { root, remote } = repository();
    const calls = [];
    const { requests, fetchImpl } = gitea();
    const createPull = createPullCreator({ root, gitea: GITEA, token: TOKEN, fetchImpl, run: (command, args, options, done) => (calls.push(args), execFile(command, args, options, done)) });
    assert.deepEqual(await createPull(TASK), { number: 9, url: "https://git.example.test/o/r/pulls/9" });
    assert.match(git(remote, "log", "-1", "--format=%s%n%b", TASK.branch), /Fix the hero \(workbench task pull0001\)\nRefs #134/);
    assert.equal(JSON.stringify(calls).includes(TOKEN), false, "never in process arguments");
    const create = requests.find((entry) => entry.init.method === "POST");
    assert.equal(create.url, "https://git.example.test/api/v1/repos/o/r/pulls");
    assert.equal(create.init.headers.Authorization, `token ${TOKEN}`);
    assert.equal(create.init.redirect, "error");
    assert.deepEqual({ ...JSON.parse(create.init.body), body: undefined }, { head: TASK.branch, base: "develop", title: "Fix the hero", body: undefined });
    rmSync(root, { recursive: true, force: true });
  });

  test("a retry after a failed Gitea call commits nothing new and opens the PR", async () => {
    const { root, remote } = repository();
    const { requests, fetchImpl } = gitea({ failCreates: 1 });
    const createPull = createPullCreator({ root, gitea: GITEA, token: TOKEN, fetchImpl });
    await assert.rejects(createPull(TASK), (error) => error.status === 502);
    assert.deepEqual(await createPull(TASK), { number: 9, url: "https://git.example.test/o/r/pulls/9" });
    assert.equal(git(remote, "rev-list", "--count", TASK.branch).trim(), "2", "base and exactly one task commit");
    assert.equal(requests.filter((entry) => entry.init.method === "POST").length, 2);
    rmSync(root, { recursive: true, force: true });
  });

  test("an existing PR of the branch is found by base and head instead of opening a second one", async () => {
    const { root } = repository();
    const { requests, fetchImpl } = gitea({ existing: { number: 5, html_url: "https://git.example.test/o/r/pulls/5" } });
    const createPull = createPullCreator({ root, gitea: GITEA, token: TOKEN, fetchImpl });
    assert.deepEqual(await createPull(TASK), { number: 5, url: "https://git.example.test/o/r/pulls/5" });
    assert.equal(requests[0].url, `https://git.example.test/api/v1/repos/o/r/pulls/develop/${encodeURIComponent(TASK.branch)}`);
    assert.equal(requests.some((entry) => entry.init.method === "POST"), false);
    rmSync(root, { recursive: true, force: true });
  });

  test("a failed lookup aborts without opening a PR", async () => {
    const { root } = repository();
    const { requests, fetchImpl } = gitea({ lookupStatus: 503 });
    const createPull = createPullCreator({ root, gitea: GITEA, token: TOKEN, fetchImpl });
    await assert.rejects(createPull(TASK), (error) => error.status === 502 && /look up/.test(error.message));
    assert.equal(requests.some((entry) => entry.init.method === "POST"), false);
    rmSync(root, { recursive: true, force: true });
  });

  test("a filter named in an agent-written .gitattributes never runs while the task is committed", async () => {
    const { root, dir } = repository();
    const canary = join(root, "FILTER-RAN");
    git(dir, "config", "filter.canary.clean", `touch ${canary}; cat`);
    writeFileSync(join(dir, ".gitattributes"), "* filter=canary\n");
    const { fetchImpl } = gitea();
    await createPullCreator({ root, gitea: GITEA, token: TOKEN, fetchImpl })(TASK);
    assert.equal(existsSync(canary), false);
    rmSync(root, { recursive: true, force: true });
  });

  test("a .gitattributes committed by an earlier attempt never runs a filter on the retry", async () => {
    const { root, dir } = repository();
    const canary = join(root, "FILTER-RAN");
    git(dir, "config", "filter.canary.clean", `touch ${canary}; cat`);
    writeFileSync(join(dir, ".gitattributes"), "* filter=canary\n");
    const { fetchImpl } = gitea({ failCreates: 1 });
    const createPull = createPullCreator({ root, gitea: GITEA, token: TOKEN, fetchImpl });
    await assert.rejects(createPull(TASK), (error) => error.status === 502);
    writeFileSync(join(dir, "b.txt"), "changed after the first attempt\n");
    assert.deepEqual(await createPull(TASK), { number: 9, url: "https://git.example.test/o/r/pulls/9" });
    assert.equal(existsSync(canary), false, "the committed attributes were not trusted");
    rmSync(root, { recursive: true, force: true });
  });

  test("a hook the agent wrote under core.hooksPath never runs while the task is committed and pushed", async () => {
    const { root, dir } = repository();
    const canary = join(root, "HOOK-RAN");
    git(dir, "config", "core.hooksPath", ".githooks");
    mkdirSync(join(dir, ".githooks"));
    for (const hook of ["post-index-change", "post-commit", "reference-transaction"]) writeFileSync(join(dir, ".githooks", hook), `#!/bin/sh\ntouch ${canary}\n`, { mode: 0o755 });
    const { fetchImpl } = gitea();
    await createPullCreator({ root, gitea: GITEA, token: TOKEN, fetchImpl })(TASK);
    assert.equal(existsSync(canary), false);
    rmSync(root, { recursive: true, force: true });
  });

  test("a refused request becomes 502 without the token in the message", async () => {
    const fetchImpl = async (url, init = {}) => ((init.method ?? "GET") === "GET" ? new Response("{}", { status: 404 }) : new Response("{}", { status: 422 }));
    const createPull = createPullCreator({ root: "/x", gitea: GITEA, token: TOKEN, run: (c, a, o, done) => done(null, a.includes("merge-base") ? "a".repeat(40) : ""), fetchImpl });
    await assert.rejects(createPull({ id: "x", issue: 1, title: "t", agent: "ollama", branch: "b", worktree: "w" }), (error) => error.status === 502 && !error.message.includes(TOKEN));
  });
});

describe("Pull request rules of the runner (R-54-12)", () => {
  test("only a finished task with changes, once, and only with a work token", async () => {
    const created = [];
    const { runner } = harness({ hold: true, pull: async (task) => (created.push(task.id), { number: 7, url: null }) });
    await runner.start(ok);
    await assert.rejects(runner.pull("abcd1234"), (error) => error.status === 409, "still running");
    runner.cancel("abcd1234");
    await runner.idle();
    const task = await runner.pull("abcd1234");
    assert.deepEqual(task.pull, { number: 7, url: null });
    await assert.rejects(runner.pull("abcd1234"), (error) => error.status === 409, "only once");
    assert.deepEqual(created, ["abcd1234"]);
    await assert.rejects(runner.pull("zzzz9999"), (error) => error.status === 404);
    const without = harness();
    await without.runner.start(ok);
    await without.runner.idle();
    await assert.rejects(without.runner.pull("abcd1234"), (error) => error.status === 503);
  });
});
