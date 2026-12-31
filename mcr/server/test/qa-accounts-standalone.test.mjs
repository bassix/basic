// bin/ensure-role-accounts.sh (and its tests) copies only qa-accounts.mjs and qa-registry.mjs
// into a standalone directory and runs them with Node, so qa-accounts.mjs must stay self-contained.
import { test } from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";

const serverDir = join(dirname(fileURLToPath(import.meta.url)), "..");

test("qa-registry.mjs and qa-accounts.mjs load standalone without sibling modules", async () => {
  const dir = await mkdtemp(join(tmpdir(), "qa-accounts-standalone-"));
  try {
    await copyFile(join(serverDir, "qa-accounts.mjs"), join(dir, "qa-accounts.mjs"));
    await copyFile(join(serverDir, "qa-registry.mjs"), join(dir, "qa-registry.mjs"));
    const registryUrl = pathToFileURL(join(dir, "qa-registry.mjs")).href;
    const result = await new Promise((resolve) => {
      execFile(
        process.execPath,
        ["--input-type=module", "-e", `await import(${JSON.stringify(registryUrl)});`],
        { cwd: dir },
        (error, stdout, stderr) => resolve({ code: error ? (error.code ?? 1) : 0, stdout, stderr }),
      );
    });
    assert.equal(result.code, 0, result.stderr || result.stdout);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
