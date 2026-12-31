import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { tmpdir } from "node:os";
import { fixtureEnvironment } from "../../tools/test.mjs";

const CANARY = "SYNTHETIC-ENV-ONLY-801";

test("fixture environment positively selects OS settings without reading operator values", () => {
  const env = fixtureEnvironment("/synthetic-fixture", { PATH: "/bin", MCR_PROJECT_ROOT: "/operator", MCR_GITEA_TOKEN: CANARY, GITEA_TOKEN_CODEX: CANARY, NODE_OPTIONS: "--bad-option", GIT_CONFIG_GLOBAL: "/operator/git", HOME: "/operator/home" });
  assert.equal(env.PATH, "/bin");
  assert.equal(env.MCR_PROJECT_ROOT, "/synthetic-fixture/project");
  assert.equal(env.HOME, "/synthetic-fixture/home");
  assert.doesNotMatch(JSON.stringify(env), /SYNTHETIC|operator|bad-option/);
});

test("standard entry ignores a linked synthetic env and inherited credentials; explicit config tests still pass", () => {
  const root = mkdtempSync(join(tmpdir(), "mcr-entry-isolation-"));
  try {
    const observed = join(root, "observed"); mkdirSync(observed);
    const envFile = join(root, "synthetic.env");
    writeFileSync(envFile, `MCR_GITEA_TOKEN=${CANARY}\nGITEA_TOKEN_CLAUDE=${CANARY}\nMCR_PORT=invalid\nMCR_BIND=0.0.0.0\n`);
    symlinkSync(envFile, join(observed, ".env"));
    // If consulted, the synthetic inherited/project settings would fail or alter the policy.
    const result = spawnSync(process.execPath, ["mcr/tools/test.mjs", "mcr/server/test/helpers/config-probe.mjs", "mcr/server/test/config.test.mjs", "mcr/server/test/sqlite.test.mjs"], {
      cwd: new URL("../../..", import.meta.url), encoding: "utf8", timeout: 60000, maxBuffer: 2 * 1024 * 1024,
      env: { ...process.env, MCR_PROJECT_ROOT: observed, MCR_GITEA_TOKEN: CANARY, GITEA_TOKEN_CLAUDE: CANARY, GITEA_TOKEN_CODEX: CANARY, MCR_BIND: "0.0.0.0", MCR_HOSTS: "", GIT_CONFIG_GLOBAL: join(root, "missing-operator-gitconfig") },
    });
    assert.equal(result.status, 0, result.stdout + result.stderr);
    assert.doesNotMatch(result.stdout + result.stderr, /SYNTHETIC-ENV-ONLY-801/);
    assert.match(result.stdout, /explicit|environment takes precedence/);
  } finally { rmSync(root, { recursive: true, force: true }); }
});
