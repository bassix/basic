// Executed only through the hermetic fixture entry; no operator data belongs here.
import assert from "node:assert/strict";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { test } from "node:test";
import { loadConfig } from "../../config.mjs";

test("default fixture config has no inherited operator configuration", () => {
  assert.equal(existsSync(join(process.env.MCR_PROJECT_ROOT, ".env")), false);
  assert.equal(existsSync(join(process.env.MCR_PROJECT_ROOT, ".accounts.json")), false);
  const config = loadConfig();
  assert.equal(config.gitea.token, null);
  assert.equal(config.workbench.pullToken, null);
  assert.equal(config.bind, "127.0.0.1");
  assert.equal(config.port, 10290);
  assert.equal(process.env.GITEA_TOKEN_CODEX, undefined);
  assert.equal(process.env.NODE_OPTIONS, undefined);
  assert.equal(process.env.GIT_CONFIG_GLOBAL, undefined);
  // HOME is an empty fixture directory, so Git/CLI helpers do not read global operator settings.
  assert.equal(existsSync(join(process.env.HOME, ".gitconfig")), false);
});
