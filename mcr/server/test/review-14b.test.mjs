// Tests for the findings from review round 2 of PR #14: no helper process from core.fsmonitor, path-free start errors,
// no revision loop through retention notes, restored state stays stale until the first success.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createGitAdapter } from "../adapters/git.mjs";
import { Collector } from "../collector.mjs";
import { SnapshotStore } from "../store.mjs";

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
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
delete env.GIT_DIR;
delete env.GIT_WORK_TREE;

function trackedFile(root) {
  execFileSync("git", ["init", "-q"], { cwd: root, env });
  const file = join(root, "a.txt");
  writeFileSync(file, "a\n");
  // The reader compares whole seconds and ignores ctime. A same-size edit needs a distinct mtime.
  utimesSync(file, 1_700_000_000, 1_700_000_000);
  execFileSync("git", ["add", "a.txt"], { cwd: root, env });
  execFileSync("git", ["-c", "maintenance.auto=false", "commit", "-qm", "a"], { cwd: root, env });
}

describe("Git starts no configured helper process (R-51-15)", () => {
  test("core.fsmonitor in the observed repository is not executed while reading", async () => {
    const root = temp("mcr-fsmonitor-");
    const canary = join(temp("mcr-canary-"), "executed");
    trackedFile(root);
    const hook = join(root, "fsmonitor.sh");
    writeFileSync(hook, `#!/bin/sh\ntouch "${canary}"\n`);
    chmodSync(hook, 0o755);
    execFileSync("git", ["config", "core.fsmonitor", hook], { cwd: root, env });
    writeFileSync(join(root, "a.txt"), "b\n");
    const result = await createGitAdapter({ root, tmpDir: temp("mcr-gittmp-") }).run();
    assert.equal(result.data.changed_tracked, 1);
    assert.equal(existsSync(canary), false, "the configured helper process must not run");
  });
});

describe("Start errors without paths (R-51-14)", () => {
  test("an unusable storage yields a fixed message without path and without stack trace", () => {
    const root = temp("mcr-start-");
    execFileSync("git", ["init", "-q"], { cwd: root, env });
    const result = spawnSync(process.execPath, [join(here, "..", "main.mjs")], { env: { PATH: process.env.PATH, MCR_PROJECT_ROOT: root, MCR_DATA_DIR: "/dev/null/var", MCR_PORT: "15199" }, encoding: "utf8", timeout: 10000 });
    assert.equal(result.status, 4);
    assert.match(result.stderr, /^MCR: Storage unusable \(ENOTDIR\)\s*$/);
    assert.ok(!result.stderr.includes(root) && !result.stderr.includes("/dev/null") && !result.stderr.includes(here) && !result.stderr.includes(" at "), result.stderr);
  });
});

describe("Retention without a revision loop (R-51-04, R-51-10)", () => {
  test("after the limit is reached unchanged cycles produce no new revision", async () => {
    const dir = temp("mcr-retention-loop-");
    const store = new SnapshotStore(dir, { maxRevisions: 2 });
    store.load();
    let head = 0;
    const adapter = { id: "git", run: async () => ({ data: { head: `h${head}` } }) };
    const collector = new Collector({ adapters: [adapter], store, intervalS: 30, clock: () => new Date(Date.UTC(2026, 9, 24)) });
    for (let i = 0; i < 4; i += 1) {
      head = i;
      await collector.runCycle("start");
    }
    const revision = store.current.revision;
    for (let i = 0; i < 6; i += 1) await collector.runCycle("start");
    assert.equal(store.current.revision, revision, "constant data, no further revision");
    assert.ok(store.current.notices.some((notice) => notice.id === "retention-revisions"));
    assert.ok(collector.view().freshness.retention.revisions_removed > 0, "numbers in the freshness block");
  });
});

describe("Fast restart with a failing source (R-51-04, R-51-05)", () => {
  test("a stored success one second old stays stale after a failure, only a success makes it fresh", async () => {
    const dir = temp("mcr-quick-restart-");
    const T0 = Date.UTC(2026, 9, 24, 12, 0, 0);
    let fail = false;
    const adapter = { id: "git", run: async () => (fail ? Promise.reject(Object.assign(new Error("broken"), { code: "EXIT", expose: true })) : { data: { head: "abc" } }) };
    const first = new SnapshotStore(dir);
    first.load();
    await new Collector({ adapters: [adapter], store: first, intervalS: 30, clock: () => new Date(T0) }).runCycle("start");
    fail = true;
    const second = new SnapshotStore(dir);
    second.load();
    let now = T0 + 1000;
    const collector = new Collector({ adapters: [adapter], store: second, intervalS: 30, clock: () => new Date(now) });
    await collector.runCycle("start");
    assert.equal(collector.view().freshness.sources.find((s) => s.id === "git").status, "stale");
    fail = false;
    now += 1000;
    await collector.runCycle("start");
    assert.equal(collector.view().freshness.sources.find((s) => s.id === "git").status, "fresh");
  });
});

describe("Git starts no filter from attributes (R-51-15, review #14 round 3)", () => {
  function repoWithFilter(place, line = "*.txt filter=probe\n") {
    const root = temp(`mcr-filter-${place}-`);
    const canaryDir = temp("mcr-filter-canary-");
    trackedFile(root);
    const filter = join(canaryDir, "filter.sh");
    writeFileSync(filter, `#!/bin/sh\ntouch "${join(canaryDir, "CANARY")}"\ncat\n`);
    chmodSync(filter, 0o755);
    execFileSync("git", ["config", "filter.probe.clean", filter], { cwd: root, env });
    if (place === "worktree") writeFileSync(join(root, ".gitattributes"), line);
    else writeFileSync(join(root, ".git", "info", "attributes"), line);
    // Same size, different content and new mtime: git status must compare the content and would start the filter.
    writeFileSync(join(root, "a.txt"), "b\n");
    return { root, canary: join(canaryDir, "CANARY") };
  }

  test("filter from .gitattributes in the working tree does not run, the change is counted", async () => {
    const { root, canary } = repoWithFilter("worktree");
    const result = await createGitAdapter({ root, tmpDir: temp("mcr-gittmp-") }).run();
    assert.equal(existsSync(canary), false, "the filter must not run");
    assert.equal(result.data.changed_tracked, 1);
  });

  test("filter from .git/info/attributes does not run because Git never reads its attributes and configuration", async () => {
    const { root, canary } = repoWithFilter("info");
    const result = await createGitAdapter({ root, tmpDir: temp("mcr-gittmp-") }).run();
    assert.equal(existsSync(canary), false, "the filter must not run");
    assert.equal(result.data.changed_tracked, 1);
  });

  test("filter assignment without spaces (\"*.txt\"filter=probe) does not run either", async () => {
    const { root, canary } = repoWithFilter("info", '"*.txt"filter=probe\n');
    const result = await createGitAdapter({ root, tmpDir: temp("mcr-gittmp-") }).run();
    assert.equal(existsSync(canary), false);
    assert.equal(result.data.changed_tracked, 1);
  });
});

describe("Git starts no gpg.program via log.showSignature (R-51-15)", () => {
  test("log.showSignature=true with canary gpg in the observed repository: the program does not run", async () => {
    const root = temp("mcr-gpg-");
    const canaryDir = temp("mcr-gpg-canary-");
    execFileSync("git", ["init", "-q"], { cwd: root, env });
    writeFileSync(join(root, "a.txt"), "a\n");
    execFileSync("git", ["add", "a.txt"], { cwd: root, env });
    execFileSync("git", ["commit", "-qm", "a"], { cwd: root, env });
    const gpg = join(canaryDir, "gpg.sh");
    writeFileSync(gpg, `#!/bin/sh\ntouch "${join(canaryDir, "CANARY")}"\nexit 1\n`);
    chmodSync(gpg, 0o755);
    execFileSync("git", ["config", "log.showSignature", "true"], { cwd: root, env });
    execFileSync("git", ["config", "gpg.program", gpg], { cwd: root, env });
    const result = await createGitAdapter({ root, tmpDir: temp("mcr-gittmp-") }).run();
    assert.ok(result.data.head_committed_at);
    assert.equal(existsSync(join(canaryDir, "CANARY")), false, "gpg.program must not run");
  });
});

describe("No object fetch and no writing to the split index (R-51-07, R-51-15, pre-review #14)", () => {
  test("a promisor remote with a canary SSH command is not contacted when an object is missing", async () => {
    const root = temp("mcr-promisor-");
    const canaryDir = temp("mcr-promisor-canary-");
    execFileSync("git", ["init", "-q"], { cwd: root, env });
    writeFileSync(join(root, "a.txt"), "a\n");
    execFileSync("git", ["add", "a.txt"], { cwd: root, env });
    execFileSync("git", ["commit", "-qm", "a"], { cwd: root, env });
    const ssh = join(canaryDir, "ssh.sh");
    writeFileSync(ssh, `#!/bin/sh\ntouch "${join(canaryDir, "CANARY")}"\nexit 1\n`);
    chmodSync(ssh, 0o755);
    execFileSync("git", ["config", "core.repositoryformatversion", "1"], { cwd: root, env });
    execFileSync("git", ["config", "extensions.partialClone", "probe"], { cwd: root, env });
    execFileSync("git", ["config", "remote.probe.promisor", "true"], { cwd: root, env });
    execFileSync("git", ["config", "remote.probe.url", "ssh://example.invalid/repo"], { cwd: root, env });
    execFileSync("git", ["config", "core.sshCommand", ssh], { cwd: root, env });
    // Remove the commit object of HEAD: `git log` would need it and would try to load it via lazy fetch.
    const head = execFileSync("git", ["rev-parse", "HEAD"], { cwd: root, env, encoding: "utf8" }).trim();
    rmSync(join(root, ".git", "objects", head.slice(0, 2), head.slice(2)));
    await createGitAdapter({ root, tmpDir: temp("mcr-gittmp-") }).run().catch(() => {});
    assert.equal(existsSync(join(canaryDir, "CANARY")), false, "no SSH call, no object fetch");
  });

  test("an existing split index: sharedindex files keep content and timestamp", async () => {
    const { statSync, readdirSync, readFileSync } = await import("node:fs");
    const root = temp("mcr-split-");
    execFileSync("git", ["init", "-q"], { cwd: root, env });
    writeFileSync(join(root, "a.txt"), "a\n");
    execFileSync("git", ["add", "a.txt"], { cwd: root, env });
    execFileSync("git", ["commit", "-qm", "a"], { cwd: root, env });
    execFileSync("git", ["update-index", "--split-index"], { cwd: root, env });
    const shared = readdirSync(join(root, ".git")).filter((name) => name.startsWith("sharedindex."));
    assert.ok(shared.length > 0, "split index created");
    const before = shared.map((name) => [name, statSync(join(root, ".git", name)).mtimeMs, readFileSync(join(root, ".git", name)).toString("hex")]);
    const indexBefore = statSync(join(root, ".git", "index")).mtimeMs;
    await new Promise((r) => setTimeout(r, 20));
    await createGitAdapter({ root, tmpDir: temp("mcr-gittmp-") }).run();
    for (const [name, mtime, content] of before) {
      assert.equal(statSync(join(root, ".git", name)).mtimeMs, mtime, `${name}: timestamp unchanged`);
      assert.equal(readFileSync(join(root, ".git", name)).toString("hex"), content);
    }
    assert.equal(statSync(join(root, ".git", "index")).mtimeMs, indexBefore, "Index unchanged");
  });
});
