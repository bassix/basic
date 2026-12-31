// Tests for the findings from review round 4 of PR #14: private Git copy asynchronous, bounded, abortable and without
// leftovers; ambiguity only via the six key fields; missing cache values are unknown, not 0.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { buildPrivateGitDir, createGitAdapter, resolveGitDirs } from "../adapters/git.mjs";
import { createJail, createWorkJail } from "../jail.mjs";
import { readAiLog } from "../adapters/ailog.mjs";
import { createStatsAdapter } from "../adapters/stats.mjs";
import { aggregateUsage } from "../metrics/usage.mjs";
import { SnapshotStore } from "../store.mjs";

const dirs = [];
const temp = (prefix) => {
  const dir = mkdtempSync(join(tmpdir(), prefix));
  dirs.push(dir);
  return dir;
};
after(() => {
  for (const dir of dirs) {
    rmSync(dir, { recursive: true, force: true });
  }
});
const env = { ...process.env, GIT_AUTHOR_NAME: "t", GIT_AUTHOR_EMAIL: "t@example.invalid", GIT_COMMITTER_NAME: "t", GIT_COMMITTER_EMAIL: "t@example.invalid" };
delete env.GIT_DIR;
delete env.GIT_WORK_TREE;

function repo() {
  const root = temp("mcr-gitcopy-");
  execFileSync("git", ["init", "-q"], { cwd: root, env });
  writeFileSync(join(root, "a.txt"), "a\n");
  execFileSync("git", ["add", "a.txt"], { cwd: root, env });
  execFileSync("git", ["commit", "-qm", "a"], { cwd: root, env });
  return root;
}

describe("Private Git copy bounded and without leftovers (R-51-15, review #14 round 4)", () => {
  test("too many reference files: error TOO_LARGE, no directory is left behind", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    for (let i = 0; i < 30; i++) writeFileSync(join(root, ".git", "refs", "tags", `t${i}`), "0".repeat(40) + "\n");
    await assert.rejects(buildPrivateGitDir(tmpDir, resolveGitDirs(root), { limits: { files: 10, bytes: 1 << 30 } }), (error) => error.code === "TOO_LARGE" && error.expose === true);
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("too many bytes (large index): error TOO_LARGE before copying", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    await assert.rejects(buildPrivateGitDir(tmpDir, resolveGitDirs(root), { limits: { files: 1000, bytes: 16 } }), (error) => error.code === "TOO_LARGE");
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("adapter reports the limit as a source error and leaves nothing behind", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    mkdirSync(join(root, ".git", "refs", "many"));
    // Default limit of 20,000 files: just above it.
    for (let i = 0; i <= 20000; i++) writeFileSync(join(root, ".git", "refs", "many", `r${i}`), "");
    await assert.rejects(createGitAdapter({ root, tmpDir }).run(), (error) => error.code === "TOO_LARGE");
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("copy error after creation: directory is removed", { skip: process.getuid?.() === 0 ? "root reads everything" : false }, async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    const locked = join(root, ".git", "refs", "tags", "v1");
    writeFileSync(locked, "0".repeat(40) + "\n");
    // Measuring via lstat succeeds (size is visible without read permission), only copying after mkdtemp fails.
    chmodSync(locked, 0o000);
    let created = false;
    const signal = { get aborted() {
      created ||= readdirSync(tmpDir).length > 0;
      return false;
    } };
    try {
      await assert.rejects(buildPrivateGitDir(tmpDir, resolveGitDirs(root), { signal }), (error) => error.code === "EACCES");
    } finally {
      chmodSync(locked, 0o644);
    }
    assert.equal(created, true, "the error must occur after the directory is created");
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("abort during construction (after creation): TIMEOUT, directory is removed", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    // The signal flips as soon as the copy is created: this way the abort takes effect between copy steps.
    const signal = { get aborted() {
      return readdirSync(tmpDir).length > 0;
    } };
    await assert.rejects(createGitAdapter({ root, tmpDir }).run({ signal }), (error) => error.code === "TIMEOUT");
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("already aborted signal: TIMEOUT before any work", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    const controller = new AbortController();
    controller.abort();
    await assert.rejects(createGitAdapter({ root, tmpDir }).run({ signal: controller.signal }), (error) => error.code === "TIMEOUT");
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("empty directories count as entries: a tree of folders exceeds the limit", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    for (let i = 0; i < 30; i++) mkdirSync(join(root, ".git", "refs", "tags", `d${i}`));
    await assert.rejects(buildPrivateGitDir(tmpDir, resolveGitDirs(root), { limits: { files: 20, bytes: 1 << 30 } }), (error) => error.code === "TOO_LARGE");
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("if a source grows past the limit between measuring and copying, the build fails without leftovers", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    const dirs = resolveGitDirs(root);
    let grown = false;
    // As soon as the copy is created, refs/tags grows in the project; the re-measurement of the copy must notice that.
    const signal = { get aborted() {
      if (!grown && readdirSync(tmpDir).length > 0) {
        grown = true;
        for (let i = 0; i < 40; i++) writeFileSync(join(root, ".git", "refs", "tags", `late${i}`), "");
      }
      return false;
    } };
    await assert.rejects(buildPrivateGitDir(tmpDir, dirs, { signal, limits: { files: 30, bytes: 1 << 30 } }), (error) => error.code === "TOO_LARGE");
    assert.equal(grown, true);
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("restart removes leftover Git copies, other files stay", () => {
    const dataDir = temp("mcr-store-");
    mkdirSync(join(dataDir, "tmp", "git-abc123", "refs"), { recursive: true });
    writeFileSync(join(dataDir, "tmp", "other"), "x");
    new SnapshotStore(dataDir).load();
    assert.deepEqual(readdirSync(join(dataDir, "tmp")), ["other"]);
  });

  test("normal case: copy is created and removed after the run", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    const result = await createGitAdapter({ root, tmpDir }).run();
    assert.match(result.data.head, /^[0-9a-f]{40}$/);
    assert.deepEqual(readdirSync(tmpDir), []);
  });
});

describe("Budget while walking and copying (R-51-15, pre-review for round 5)", () => {
  const copyDir = (tmpDir) => {
    const [name] = readdirSync(tmpDir);
    return name ? join(tmpDir, name) : null;
  };

  test("abort in the middle of the data stream of a large file: TIMEOUT, copy removed, file not fully copied", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    writeFileSync(join(root, ".git", "refs", "tags", "gross"), Buffer.alloc(8 * 1024 * 1024, 0x61));
    let seenPartial = false;
    // Flips as soon as the target file exists: the abort takes effect between data blocks of the same file.
    const signal = { get aborted() {
      const dir = copyDir(tmpDir);
      seenPartial ||= dir !== null && existsSync(join(dir, "refs", "tags", "gross"));
      return seenPartial;
    } };
    await assert.rejects(buildPrivateGitDir(tmpDir, resolveGitDirs(root), { signal }), (error) => error.code === "TIMEOUT");
    assert.equal(seenPartial, true);
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("a real AbortSignal aborts the running stream (collector time limit ends the work, not just the waiting)", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    writeFileSync(join(root, ".git", "refs", "tags", "gross"), Buffer.alloc(32 * 1024 * 1024, 0x61));
    const controller = new AbortController();
    const build = buildPrivateGitDir(tmpDir, resolveGitDirs(root), { signal: controller.signal });
    setImmediate(() => controller.abort());
    await assert.rejects(build, (error) => error.code === "TIMEOUT");
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("byte limit applies while writing, not after a measurement", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    writeFileSync(join(root, ".git", "refs", "tags", "gross"), Buffer.alloc(256 * 1024, 0x61));
    await assert.rejects(buildPrivateGitDir(tmpDir, resolveGitDirs(root), { limits: { files: 1000, bytes: 128 * 1024 } }), (error) => error.code === "TOO_LARGE");
    assert.deepEqual(readdirSync(tmpDir), []);
  });

  test("symbolic links in refs are not followed and not copied", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    const outside = temp("mcr-outside-");
    writeFileSync(join(outside, "secret"), "CANARY-OUTSIDE\n");
    symlinkSync(join(outside, "secret"), join(root, ".git", "refs", "tags", "link"));
    const dir = await buildPrivateGitDir(tmpDir, resolveGitDirs(root));
    try {
      assert.equal(existsSync(join(dir, "refs", "tags", "link")), false);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

describe("Working directory replaced by a link after start (R-51-15, second pre-review for round 5)", () => {
  function swapToLink(tmpDir) {
    const outside = temp("mcr-outside-");
    renameSync(tmpDir, `${tmpDir}-old`);
    dirs.push(`${tmpDir}-old`);
    symlinkSync(outside, tmpDir);
    return outside;
  }

  test("Git reader: tmp linked before the fetch → WORKDIR, nothing is created outside", async () => {
    const root = repo();
    const tmpDir = join(temp("mcr-var-"), "tmp");
    mkdirSync(tmpDir);
    const adapter = createGitAdapter({ root, tmpDir });
    const outside = swapToLink(tmpDir);
    await assert.rejects(adapter.run(), (error) => error.code === "WORKDIR");
    assert.deepEqual(readdirSync(outside), []);
  });

  test("Git reader: tmp linked during construction → WORKDIR on the next access, nothing is created outside", async () => {
    const root = repo();
    for (let i = 0; i < 20; i++) writeFileSync(join(root, ".git", "refs", "tags", `t${i}`), "0".repeat(40) + "\n");
    const tmpDir = join(temp("mcr-var-"), "tmp");
    mkdirSync(tmpDir);
    let outside = null;
    // As soon as the copy is created, tmp is moved away and replaced by a link pointing outside.
    const signal = { get aborted() {
      if (outside === null && existsSync(tmpDir) && readdirSync(tmpDir).length > 0) outside = swapToLink(tmpDir);
      return false;
    } };
    await assert.rejects(buildPrivateGitDir(tmpDir, resolveGitDirs(root), { signal }), (error) => error.code === "WORKDIR");
    assert.notEqual(outside, null);
    assert.deepEqual(readdirSync(outside), []);
  });

  test("Statistics: tmp linked → WORKDIR, the script does not start", async () => {
    const root = temp("mcr-stats-");
    mkdirSync(join(root, "bin"));
    const canary = join(temp("mcr-canary-"), "ran");
    writeFileSync(join(root, "bin", "ai-log-stats.sh"), `touch "${canary}"\n`);
    const tmpDir = join(temp("mcr-var-"), "tmp");
    mkdirSync(tmpDir);
    const adapter = createStatsAdapter({ root, tmpDir });
    const outside = swapToLink(tmpDir);
    await assert.rejects(adapter.run({ dependency: { signature: "x" } }), (error) => error.code === "WORKDIR");
    assert.equal(existsSync(canary), false);
    assert.deepEqual(readdirSync(outside), []);
  });
});

describe("Skipped entries count (R-51-15, second pre-review for round 5)", () => {
  // Base cost of the fixture: smallest entry limit with which the copy succeeds without links.
  async function baseEntries(root) {
    for (let limit = 1; limit < 1000; limit++) {
      const tmpDir = temp("mcr-gittmp-");
      try {
        rmSync(await buildPrivateGitDir(tmpDir, resolveGitDirs(root), { limits: { files: limit, bytes: 1 << 30 } }), { recursive: true, force: true });
        return limit;
      } catch (error) {
        if (error.code !== "TOO_LARGE") throw error;
      }
    }
    throw new Error("no base limit found");
  }

  test("100 links: base entries + 1 directory + 100 links succeeds exactly, one fewer fails, base limit + 2 fails", async () => {
    const root = repo();
    const base = await baseEntries(root);
    mkdirSync(join(root, ".git", "refs", "links"));
    for (let i = 0; i < 100; i++) symlinkSync("/dev/null", join(root, ".git", "refs", "links", `l${i}`));
    const build = (files) => buildPrivateGitDir(temp("mcr-gittmp-"), resolveGitDirs(root), { limits: { files, bytes: 1 << 30 } });
    // Control: without counting links base + 1 (only the directory) would already succeed; this way base + 2 and base + 100 fail.
    await assert.rejects(build(base + 2), (error) => error.code === "TOO_LARGE");
    await assert.rejects(build(base + 100), (error) => error.code === "TOO_LARGE");
    const dir = await build(base + 101);
    assert.equal(existsSync(join(dir, "refs", "links", "l0")), false, "links are counted but not copied");
    rmSync(dir, { recursive: true, force: true });
  });
});

describe("Only write path jail.mjs (R-51-15, third pre-review for round 5)", () => {
  const fail = (kind) => Object.assign(new Error(kind), { code: kind });
  const outsideOf = () => temp("mcr-outside-");

  test("root replaced by a link after creation: every operation fails, nothing is created outside", async () => {
    const root = join(temp("mcr-var-"), "tmp");
    mkdirSync(join(root, "sub"), { recursive: true });
    const jail = createJail(root, fail);
    jail.check();
    const outside = outsideOf();
    mkdirSync(join(outside, "sub"));
    renameSync(root, `${root}-old`);
    symlinkSync(outside, root);
    for (const op of [() => jail.writeNew("a", "x"), () => jail.append("a", "x"), () => jail.replace("a", "x"), () => jail.mkdir("b"), () => jail.mkdirs("c/d"), () => jail.mkdtemp("git-"), () => jail.remove("sub"), () => jail.path("a"), () => jail.writeNew("sub/a", "x")]) {
      assert.throws(op, (error) => error.code === "SYMLINK");
    }
    await assert.rejects(jail.openNew("a"), (error) => error.code === "SYMLINK");
    assert.deepEqual(readdirSync(outside), ["sub"]);
    assert.deepEqual(readdirSync(join(outside, "sub")), []);
  });

  test("parent directory replaced by a link (tmp itself stays real): REPLACED, nothing is created outside", () => {
    const base = temp("mcr-base-");
    const root = join(base, "var", "tmp");
    mkdirSync(root, { recursive: true });
    const jail = createJail(root, fail);
    jail.check();
    const outside = outsideOf();
    mkdirSync(join(outside, "tmp"));
    renameSync(join(base, "var"), join(base, "var-old"));
    symlinkSync(outside, join(base, "var"));
    assert.throws(() => jail.writeNew("a", "x"), (error) => error.code === "REPLACED");
    assert.throws(() => jail.mkdtemp("git-"), (error) => error.code === "REPLACED");
    assert.deepEqual(readdirSync(join(outside, "tmp")), []);
  });

  test("intermediate component replaced by a link: writing below it fails, nothing is created outside", async () => {
    const root = temp("mcr-var-");
    const jail = createJail(root, fail);
    const name = jail.mkdtemp("git-");
    jail.mkdirs(join(name, "refs", "tags"));
    const outside = outsideOf();
    mkdirSync(join(outside, "refs", "tags"), { recursive: true });
    renameSync(join(root, name), join(root, `${name}-old`));
    symlinkSync(outside, join(root, name));
    assert.throws(() => jail.writeNew(join(name, "HEAD"), "x"), (error) => error.code === "SYMLINK");
    assert.throws(() => jail.writeNew(join(name, "refs", "tags", "v1"), "x"), (error) => error.code === "SYMLINK");
    assert.throws(() => jail.mkdir(join(name, "info")), (error) => error.code === "SYMLINK");
    await assert.rejects(jail.openNew(join(name, "index")), (error) => error.code === "SYMLINK");
    assert.deepEqual(readdirSync(outside), ["refs"]);
    assert.deepEqual(readdirSync(join(outside, "refs", "tags")), []);
  });

  test("link as target: writeNew, append and openNew report SYMLINK, the target stays unchanged", async () => {
    const root = temp("mcr-var-");
    const jail = createJail(root, fail);
    const target = join(outsideOf(), "target-file");
    writeFileSync(target, "UNCHANGED");
    symlinkSync(target, join(root, "a"));
    assert.throws(() => jail.writeNew("a", "x"), (error) => error.code === "SYMLINK");
    assert.throws(() => jail.append("a", "x"), (error) => error.code === "SYMLINK");
    await assert.rejects(jail.openNew("a"), (error) => error.code === "SYMLINK");
    assert.equal(readFileSync(target, "utf8"), "UNCHANGED");
  });

  test("relative paths with .., absolute or empty: PATH", () => {
    const jail = createJail(temp("mcr-var-"), fail);
    for (const rel of ["../x", "a/../../x", "/etc/x", "", "."]) assert.throws(() => jail.writeNew(rel, "x"), (error) => error.code === "PATH", rel);
  });

  test("Git copy: tmp linked right after writing config → WORKDIR before HEAD, nothing is created outside", async () => {
    const root = repo();
    const tmpDir = join(temp("mcr-var-"), "tmp");
    mkdirSync(tmpDir);
    const real = createWorkJail(tmpDir);
    let outside = null;
    const jail = { ...real, writeNew(rel, data, mode) {
      real.writeNew(rel, data, mode);
      if (rel.endsWith("config") && outside === null) {
        outside = outsideOf();
        renameSync(tmpDir, `${tmpDir}-old`);
        symlinkSync(outside, tmpDir);
      }
    } };
    await assert.rejects(buildPrivateGitDir(tmpDir, resolveGitDirs(root), { jail }), (error) => error.code === "WORKDIR");
    assert.deepEqual(readdirSync(outside), []);
  });

  test("Git copy: only git-* linked after config → WORKDIR on the next write, nothing is created outside", async () => {
    const root = repo();
    const tmpDir = temp("mcr-gittmp-");
    const real = createWorkJail(tmpDir);
    let outside = null;
    const jail = { ...real, writeNew(rel, data, mode) {
      real.writeNew(rel, data, mode);
      if (rel.endsWith("config") && outside === null) {
        outside = outsideOf();
        const name = rel.split("/")[0];
        renameSync(join(tmpDir, name), join(tmpDir, `${name}-old`));
        symlinkSync(outside, join(tmpDir, name));
      }
    } };
    await assert.rejects(buildPrivateGitDir(tmpDir, resolveGitDirs(root), { jail }), (error) => error.code === "WORKDIR");
    assert.deepEqual(readdirSync(outside), []);
  });

  test("git.mjs, stats.mjs and store.mjs contain no direct fs write calls", () => {
    const writes = /(?<![\w.])(writeFile|writeFileSync|appendFile|appendFileSync|mkdir|mkdirSync|mkdtemp|mkdtempSync|rm|rmSync|rmdir|rmdirSync|rename|renameSync|createWriteStream|cp|cpSync|copyFile|copyFileSync|open|openSync|symlink|symlinkSync|link|linkSync|unlink|unlinkSync|truncate|truncateSync|chmod|chmodSync|utimes|utimesSync)\s*\(/;
    for (const file of ["../adapters/git.mjs", "../adapters/stats.mjs", "../store.mjs"]) {
      const source = readFileSync(new URL(file, import.meta.url), "utf8");
      const lines = source.split("\n").filter((line) => !line.trim().startsWith("//"));
      const hits = lines.filter((line) => writes.test(line));
      assert.deepEqual(hits, [], file);
    }
  });
});

describe("Storage follows no symbolic link (R-51-15, pre-review for round 5)", () => {
  const content = { sources: [] };

  test("snapshots as a link pointing outside: start refused, nothing is written outside", () => {
    const dataDir = temp("mcr-store-");
    const outside = temp("mcr-outside-");
    symlinkSync(outside, join(dataDir, "snapshots"));
    assert.throws(() => new SnapshotStore(dataDir).load(), (error) => error.code === "SYMLINK");
    assert.deepEqual(readdirSync(outside), []);
  });

  test("tmp as a link pointing outside: start refused, leftover git-* outside stay untouched", () => {
    const dataDir = temp("mcr-store-");
    const outside = temp("mcr-outside-");
    mkdirSync(join(outside, "git-fremd"));
    symlinkSync(outside, join(dataDir, "tmp"));
    assert.throws(() => new SnapshotStore(dataDir).load(), (error) => error.code === "SYMLINK");
    assert.deepEqual(readdirSync(outside), ["git-fremd"]);
  });

  test("Storage itself as a link: start refused", () => {
    const real = temp("mcr-store-");
    const link = join(temp("mcr-link-"), "var");
    symlinkSync(real, link);
    assert.throws(() => new SnapshotStore(link).load(), (error) => error.code === "SYMLINK");
  });

  for (const name of ["latest.json", "events.jsonl", "seen.json", "sources.json", "retention.json", "history.json", "mcr.db", "mcr.db-wal", "mcr.db-shm"]) {
    test(`${name} as a link pointing outside: start refused, target unchanged`, () => {
      const dataDir = temp("mcr-store-");
      const target = join(temp("mcr-outside-"), "target-file");
      writeFileSync(target, "UNCHANGED");
      symlinkSync(target, join(dataDir, name));
      assert.throws(() => new SnapshotStore(dataDir).load(), (error) => error.code === "SYMLINK");
      assert.equal(readFileSync(target, "utf8"), "UNCHANGED");
    });
  }

  test("link created only after start: writing refused, target unchanged", () => {
    const dataDir = temp("mcr-store-");
    const store = new SnapshotStore(dataDir);
    store.load();
    const target = join(temp("mcr-outside-"), "target-file");
    writeFileSync(target, "UNCHANGED");
    symlinkSync(target, join(dataDir, "events.jsonl"));
    assert.throws(() => store.addEvents([{ id: "e1" }]), (error) => error.code === "SYMLINK");
    assert.throws(() => store.saveSources({}), (error) => error.code === "SYMLINK");
    assert.throws(() => store.publish({ content, contentHash: "h1", publishedAt: "2026-10-25T00:00:00.000Z" }), (error) => error.code === "SYMLINK");
    assert.equal(readFileSync(target, "utf8"), "UNCHANGED");
  });

  test("obsolete intermediate symlink is never followed by SQLite writes", () => {
    const dataDir = temp("mcr-store-");
    const store = new SnapshotStore(dataDir);
    store.load();
    const target = join(temp("mcr-outside-"), "target-file");
    writeFileSync(target, "UNCHANGED");
    symlinkSync(target, join(dataDir, `sources.json.${process.pid}.tmp`));
    store.saveSources({ git: { n: 1 } });
    assert.equal(readFileSync(target, "utf8"), "UNCHANGED");
    assert.deepEqual(store.restoredSources, { git: { n: 1 } });
  });

  test("normal operation: publishing and events keep working", () => {
    const dataDir = temp("mcr-store-");
    const store = new SnapshotStore(dataDir);
    store.load();
    assert.equal(store.publish({ content, contentHash: "h1", publishedAt: "2026-10-25T00:00:00.000Z" }), true);
    store.addEvents([{ id: "e0" }]);
    assert.deepEqual(store.addEvents([{ id: "e1" }]).map((event) => event.id), ["e1"]);
    assert.deepEqual(store.eventsAfter(null, 10), [{ id: "e1" }]);
  });
});

describe("Ambiguity only via the six key fields (R-51-03, review #14 round 4)", () => {
  test("same six fields, different role: two events, both ambiguous", async () => {
    const root = temp("mcr-ailog-");
    const dir = join(root, "ai-log");
    mkdirSync(dir);
    const head = "# 2026-10-24 10:00:00 CEST · codex → claude-code\n\n```yaml\nsession: s\nturn: 1\nevent: review\nseq: 1\n";
    writeFileSync(join(dir, "20261024-100000-codex-claude-code.md"), `${head}role: review\n\`\`\`\n\nText\n`);
    writeFileSync(join(dir, "20261024-100000-codex-claude-code-2.md"), `${head}role: review-pr\n\`\`\`\n\nText\n`);
    const { events, quality } = await readAiLog({ root });
    assert.equal(events.length, 2);
    assert.equal(quality.duplicates, 0);
    assert.equal(quality.ambiguous, 2);
  });
});

describe("Missing cache values are unknown (R-51-09, K-62, review #14 round 4)", () => {
  const ev = (sender, tokens) => ({ sender, recipient: "x", event: "answer", session: "s", issue: 12, role: null, thread: null, tokens });

  test("without cache fields all cache values stay null, counter 0", () => {
    const { by_issue } = aggregateUsage([ev("codex", { input: 1, output: 2 })]);
    const codex = by_issue["12"].agents.codex;
    assert.equal(codex.tokens, 3);
    for (const key of ["cache_read", "cache_creation", "cached_input", "reasoning_output"]) {
      assert.equal(codex[key], null, key);
      assert.equal(codex.cache_counts[key], 0, key);
    }
  });

  test("partial sum with completeness: value only from entries with the field, counter gives their number", () => {
    const { by_issue } = aggregateUsage([ev("codex", { input: 1, cached_input: 0 }), ev("codex", { input: 1 }), ev("codex", { input: 1, cached_input: 5 })]);
    const codex = by_issue["12"].agents.codex;
    assert.equal(codex.cached_input, 5);
    assert.equal(codex.cache_counts.cached_input, 2);
    assert.equal(codex.cache_read, null);
  });
});
