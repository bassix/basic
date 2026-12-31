// Tests for the shared ai-log directory listing cache: fixtures are created in the temp directory, never in the repository.
import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, relative } from "node:path";
import { findLog, forgetLogDirectories, listLogDirectory, listLogs } from "../log-directory.mjs";

const roots = [];
let dir;

function freshDir() {
  const made = mkdtempSync(join(tmpdir(), "mcr-log-dir-"));
  roots.push(made);
  return made;
}

beforeEach(() => {
  forgetLogDirectories();
  dir = freshDir();
});

after(() => {
  forgetLogDirectories();
  for (const made of roots) rmSync(made, { recursive: true, force: true });
});

describe("Shared log directory listing", () => {
  test("two calls without a change list once", async () => {
    writeFileSync(join(dir, "a.md"), "a");
    let listings = 0;
    const deps = {
      stat,
      readdir: async (...args) => {
        listings++;
        return readdir(...args);
      },
    };

    const first = await listLogDirectory(dir, deps);
    const second = await listLogDirectory(dir, deps);
    assert.equal(listings, 1);
    assert.equal(second, first);
    assert.deepEqual(first.map((entry) => entry.name), ["a.md"]);
  });

  test("two calls at the same moment share one listing", async () => {
    writeFileSync(join(dir, "a.md"), "a");
    let listings = 0;
    let started;
    const listingStarted = new Promise((resolve) => { started = resolve; });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const deps = {
      stat,
      readdir: async (...args) => {
        listings++;
        started();
        await gate;
        return readdir(...args);
      },
    };

    const first = listLogDirectory(dir, deps);
    const second = listLogDirectory(dir, deps);
    await listingStarted;
    release();
    const [one, two] = await Promise.all([first, second]);
    assert.equal(listings, 1);
    assert.equal(one, two);
    assert.deepEqual(one.map((entry) => entry.name), ["a.md"]);
  });

  test("a file added after a listing is seen by the next call", async () => {
    writeFileSync(join(dir, "a.md"), "a");
    utimesSync(dir, new Date(1_700_000_000_000), new Date(1_700_000_000_000));
    const first = await listLogDirectory(dir);
    assert.deepEqual(first.map((entry) => entry.name), ["a.md"]);

    writeFileSync(join(dir, "b.md"), "b");
    utimesSync(dir, new Date(1_700_000_005_000), new Date(1_700_000_005_000));
    const second = await listLogDirectory(dir);
    assert.deepEqual(second.map((entry) => entry.name).sort(), ["a.md", "b.md"]);
  });

  test("a change during a listing makes the next call list again", async () => {
    writeFileSync(join(dir, "a.md"), "a");
    utimesSync(dir, new Date(1_700_000_000_000), new Date(1_700_000_000_000));
    let listings = 0;
    const deps = {
      stat,
      readdir: async (...args) => {
        listings++;
        const snapshot = await readdir(...args);
        if (listings === 1) {
          writeFileSync(join(dir, "b.md"), "b");
          utimesSync(dir, new Date(1_700_000_005_000), new Date(1_700_000_005_000));
        }
        return snapshot;
      },
    };

    const first = await listLogDirectory(dir, deps);
    assert.deepEqual(first.map((entry) => entry.name), ["a.md"]);
    const second = await listLogDirectory(dir, deps);
    assert.equal(listings, 2);
    assert.deepEqual(second.map((entry) => entry.name).sort(), ["a.md", "b.md"]);
  });

  test("a listing whose caller stopped waiting is used by the next call", async () => {
    writeFileSync(join(dir, "a.md"), "a");
    let listings = 0;
    let started;
    const listingStarted = new Promise((resolve) => { started = resolve; });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const deps = {
      stat,
      readdir: async (...args) => {
        listings++;
        started();
        await gate;
        return readdir(...args);
      },
    };

    const timedOut = await Promise.race([
      listLogDirectory(dir, deps),
      listingStarted.then(() => "timeout"),
    ]);
    assert.equal(timedOut, "timeout");
    assert.equal(listings, 1);

    const next = listLogDirectory(dir, deps);
    release();
    const entries = await next;
    assert.equal(listings, 1);
    assert.deepEqual(entries.map((entry) => entry.name), ["a.md"]);
  });

  test("a failed listing is thrown and tried again without unhandled rejections", async () => {
    writeFileSync(join(dir, "a.md"), "a");
    let listings = 0;
    let started;
    const listingStarted = new Promise((resolve) => { started = resolve; });
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    const deps = {
      stat,
      readdir: async (...args) => {
        listings++;
        if (listings === 1) throw Object.assign(new Error("temporary read failure"), { code: "EIO" });
        if (listings === 2) {
          started();
          await gate;
          throw Object.assign(new Error("late read failure"), { code: "EIO" });
        }
        return readdir(...args);
      },
    };

    await assert.rejects(listLogDirectory(dir, deps), /temporary read failure/);

    const timedOut = await Promise.race([
      listLogDirectory(dir, deps),
      listingStarted.then(() => "timeout"),
    ]);
    assert.equal(timedOut, "timeout");
    release();
    await new Promise((resolve) => setImmediate(resolve));

    const entries = await listLogDirectory(dir, deps);
    assert.equal(listings, 3);
    assert.deepEqual(entries.map((entry) => entry.name), ["a.md"]);
  });

  test("the returned array is frozen", async () => {
    writeFileSync(join(dir, "a.md"), "a");
    const entries = await listLogDirectory(dir);
    assert.equal(Object.isFrozen(entries), true);
    assert.throws(() => entries.push("x"), TypeError);
  });
});

describe("Day folders beside the older layout (issue 2704)", () => {
  const put = (folder, name, text = "x") => {
    mkdirSync(join(dir, folder), { recursive: true });
    writeFileSync(join(dir, folder, name), text);
  };
  const names = (result) => result.entries.map((entry) => entry.name);
  // counting records which folders are listed, relative to the log.
  const counting = (listed) => ({
    stat,
    readdir: async (path, options) => {
      listed.push(relative(dir, path));
      return readdir(path, options);
    },
  });

  test("both layouts are one sorted list; a name in both counts once, from the day folder", async () => {
    put("", "20261022-100000-a-b.md");
    put("2026/10/23", "20261023-100000-a-b.md");
    put("", "20261024-100000-a-b.md");
    put("2026/10/24", "20261024-100000-a-b.md");
    put("2026/10/24", "20261101-100000-wrong-folder.md");
    put("archive", "20261001-100000-a-b.md");
    const result = await listLogs(dir);
    assert.deepEqual(names(result), ["20261022-100000-a-b.md", "20261023-100000-a-b.md", "20261024-100000-a-b.md"]);
    assert.deepEqual(result.entries.map((entry) => entry.path), [
      "20261022-100000-a-b.md", "2026/10/23/20261023-100000-a-b.md", "2026/10/24/20261024-100000-a-b.md",
    ]);
    assert.equal(result.total, 3);
    const linked = join(freshDir(), "ai-log");
    symlinkSync(dir, linked);
    assert.deepEqual(await listLogs(linked), result, "the log folder as a link");
  });

  test("links are not followed", async () => {
    const elsewhere = freshDir();
    mkdirSync(join(elsewhere, "10", "24"), { recursive: true });
    writeFileSync(join(elsewhere, "10", "24", "20261024-100000-a-b.md"), "x");
    symlinkSync(elsewhere, join(dir, "2026"));
    put("2025/01/01", "20250101-100000-a-b.md");
    symlinkSync(join(dir, "2025/01/01/20250101-100000-a-b.md"), join(dir, "2025/01/01/20250101-110000-a-b.md"));
    put("", "20250101-120000-a-b.md");
    symlinkSync(join(elsewhere, "10", "24", "20261024-100000-a-b.md"), join(dir, "20250101-130000-a-b.md"));
    symlinkSync(join(elsewhere, "10", "24", "20261024-100000-a-b.md"), join(dir, "2025/01/01/20250101-120000-a-b.md"));
    const result = await listLogs(dir);
    assert.deepEqual(names(result), ["20250101-100000-a-b.md", "20250101-120000-a-b.md"]);
    assert.equal(result.total, 2);
    for (const name of ["20261024-100000-a-b.md", "20250101-110000-a-b.md", "20250101-130000-a-b.md"]) assert.equal(await findLog(dir, name), null, name);
    assert.equal(await findLog(dir, "20250101-120000-a-b.md"), join(dir, "20250101-120000-a-b.md"), "a link in the day folder does not hide the file at the top");
  });

  test("the newest names are taken and the total counts the older days", async () => {
    put("2026/10/22", "20261022-100000-a-b.md");
    put("2026/10/23", "20261023-100000-a-b.md");
    put("2026/10/24", "20261024-100000-a-b.md");
    put("", "20261023-120000-a-b.md");
    const result = await listLogs(dir, { newest: 2 });
    assert.deepEqual(names(result), ["20261023-120000-a-b.md", "20261024-100000-a-b.md"]);
    assert.equal(result.total, 4);
  });

  test("a new log lists only the folder of its day", async () => {
    put("2025/12/31", "20251231-100000-a-b.md");
    put("2026/10/24", "20261024-100000-a-b.md");
    const old = new Date(1_700_000_000_000);
    for (const folder of ["", "2025", "2025/12", "2025/12/31", "2026", "2026/10", "2026/10/24"]) utimesSync(join(dir, folder), old, old);
    const listed = [];
    await listLogs(dir, {}, counting(listed));
    assert.equal(listed.length, 7);
    listed.length = 0;
    put("2026/10/24", "20261024-110000-a-b.md");
    const result = await listLogs(dir, { newest: 1 }, counting(listed));
    assert.deepEqual(listed, ["2026/10/24"]);
    assert.deepEqual(names(result), ["20261024-110000-a-b.md"]);
    assert.equal(result.total, 3);
  });

  test("a log is found by its name in either place, the day folder first", async () => {
    put("", "20261024-100000-a-b.md");
    assert.equal(await findLog(dir, "20261024-100000-a-b.md"), join(dir, "20261024-100000-a-b.md"));
    put("2026/10/24", "20261024-100000-a-b.md");
    assert.equal(await findLog(dir, "20261024-100000-a-b.md"), join(dir, "2026/10/24/20261024-100000-a-b.md"));
    assert.equal(await findLog(dir, "20261024-120000-a-b.md"), null);
  });
});
