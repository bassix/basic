// Tests for the Git source stat configuration (issue 2770): copies with different inodes and owners do not re-read
// unchanged files, while real size, added and deleted changes are still counted.
import { after, describe, test } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createGitAdapter } from "../adapters/git.mjs";
import { safeArgs } from "../workbench/git-safe.mjs";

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

const git = (cwd, ...args) => execFileSync("git", ["-c", "maintenance.auto=false", ...args], { cwd, env });

describe("Git source skips re-reading unchanged files across inodes (issue 2770)", () => {
  test("copied repository with different inodes reports 0 changes, does not open unchanged files, and counts size/new/deleted changes", async () => {
    const src = temp("mcr-git-stat-src-");
    git(src, "init", "-q");
    // Use a timestamp strictly older than the index so Git does not treat entries as racily clean.
    const past = new Date("2025-01-01T00:00:00Z");
    for (const [name, text] of [["keep.txt", "same\n"], ["resize.txt", "old\n"], ["remove.txt", "gone\n"]]) {
      const file = join(src, name);
      writeFileSync(file, text);
      utimesSync(file, past, past);
    }
    git(src, "add", "keep.txt", "resize.txt", "remove.txt");
    git(src, "commit", "-qm", "initial");

    const copy = join(temp("mcr-git-stat-copy-"), "repo");
    cpSync(src, copy, { recursive: true, preserveTimestamps: true });
    assert.notEqual(statSync(join(copy, "keep.txt")).ino, statSync(join(src, "keep.txt")).ino, "copied file has a new inode");

    const adapter = createGitAdapter({ root: copy, tmpDir: temp("mcr-gittmp-") });
    const clean = await adapter.run();
    assert.equal(clean.data.changed_tracked, 0);
    assert.equal(clean.data.untracked, 0);

    // Change content while keeping size and mtime identical: with core.checkStat=minimal and core.trustctime=false,
    // Git trusts the stat entry and does not open the file to re-hash it.
    const keepPath = join(copy, "keep.txt");
    const keepBefore = statSync(keepPath);
    writeFileSync(keepPath, "diff\n");
    utimesSync(keepPath, keepBefore.atime, keepBefore.mtime);
    const afterSameSize = await adapter.run();
    assert.equal(afterSameSize.data.changed_tracked, 0);
    assert.equal(afterSameSize.data.untracked, 0);

    // Real working-tree changes are still detected: different size, deleted tracked file, and a new untracked file.
    writeFileSync(join(copy, "resize.txt"), "longer content\n");
    rmSync(join(copy, "remove.txt"));
    writeFileSync(join(copy, "added.txt"), "new\n");
    const changed = await adapter.run();
    assert.equal(changed.data.changed_tracked, 2);
    assert.equal(changed.data.untracked, 1);
  });

  test("workbench safeArgs uses the same minimal stat configuration", () => {
    const args = safeArgs("a".repeat(40));
    const pairs = [];
    for (let i = 0; i < args.length - 1; i += 1) {
      if (args[i] === "-c") pairs.push(args[i + 1]);
    }
    assert.ok(pairs.includes("core.checkStat=minimal"));
    assert.ok(pairs.includes("core.trustctime=false"));
  });
});
