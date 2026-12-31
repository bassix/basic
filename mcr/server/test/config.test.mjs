// Tests for the configuration (AK-51-01, E-50-4): environment before .env, token canaries, error cases.
import { after, beforeEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { ConfigError, loadConfig } from "../config.mjs";
import { buildServices } from "../services.mjs";

const made = [];
let root;
let mcrDir;

function tempDir() {
  const dir = mkdtempSync(join(tmpdir(), "mcr-config-"));
  made.push(dir);
  return dir;
}

function writeEnv(text) {
  writeFileSync(join(root, ".env"), text);
}

beforeEach(() => {
  root = tempDir();
  mcrDir = join(root, "mcr");
  mkdirSync(mcrDir);
});
after(() => {
  for (const dir of made) rmSync(dir, { recursive: true, force: true });
});

describe("Defaults", () => {
  test("without environment and .env: port 10290, interval 30, data directory under mcr/var, root above the MCR", () => {
    const config = loadConfig({ env: {}, mcrDir });
    assert.equal(config.port, 10290);
    assert.equal(config.intervalS, 30);
    assert.equal(config.dataDir, join(mcrDir, "var"));
    assert.equal(config.projectRoot, root);
    assert.equal(config.frontendDir, join(mcrDir, "frontend"));
    assert.equal(config.gitea.owner, "bassix");
    assert.equal(config.gitea.repo, "basic");
    assert.deepEqual([...config.decisionRelays], ["claude-bot"]);
    assert.equal(config.tokenSources.agyDir, null);
    const agyPath = join(root, "agy-conversations");
    assert.equal(loadConfig({ env: { MCR_AGY_CONVERSATIONS_DIR: agyPath }, mcrDir }).tokenSources.agyDir, agyPath);
  });

  test("environment takes precedence over .env, .env fills gaps", () => {
    writeEnv("MCR_PORT=16000\nMCR_SOURCE_INTERVAL=45\nGITEA_OWNER=from-file\n");
    const config = loadConfig({ env: { MCR_PORT: "17000" }, mcrDir });
    assert.equal(config.port, 17000);
    assert.equal(config.intervalS, 45);
    assert.equal(config.gitea.owner, "from-file");
  });

  test("explicit empty network settings clear a file's LAN exposure instead of reviving it", () => {
    writeEnv("MCR_BIND=0.0.0.0\nMCR_PUBLISH_BIND=0.0.0.0\nMCR_HOSTS=mcr.example.test\n");
    const config = loadConfig({ env: { MCR_BIND: "", MCR_PUBLISH_BIND: "", MCR_HOSTS: "" }, mcrDir });
    assert.equal(config.bind, "127.0.0.1");
    assert.equal(config.publishBind, "127.0.0.1");
    assert.equal(config.lanExposure, false);
    assert.deepEqual([...config.hostNames], []);
    assert.equal(config.qaAccounts.accountsFile, join(root, ".accounts.json"));
  });

  test("an unreadable .env remains observable without blocking the private account path", (t) => {
    writeEnv("CADDY_BIND=127.0.0.1\nNGINX_BIND=127.0.0.1\n");
    const envFile = join(root, ".env");
    chmodSync(envFile, 0);
    let config;
    try {
      config = loadConfig({ env: {}, mcrDir });
    } finally {
      chmodSync(envFile, 0o600);
    }
    if (!config.envFileSkipped) {
      t.skip("current process can read a mode-000 synthetic .env");
      return;
    }
    assert.match(config.envFileSkipped, /^unreadable/);
    assert.equal(config.qaAccounts.accountsFile, join(root, ".accounts.json"));
    assert.equal(config.bind, "127.0.0.1");
    assert.equal(config.port, 10290);
  });

  test("services configuration reads from environment and .env with validation", () => {
    writeEnv("CADDY_PORT=18443\nDOZZLE_URL=https://dozzle.example\nOPEN_WEBUI_URL=ftp://wrong\nMCR_PROBE_HOST=host.docker.internal\n");
    const config = loadConfig({ env: {}, mcrDir });
    assert.equal(config.services.caddyPort, "18443");
    assert.equal(config.services.dozzleUrl, "https://dozzle.example");
    assert.equal(config.services.openWebuiUrl, "");
    assert.equal(config.services.probeHost, "host.docker.internal");
    assert.equal(config.services.nginxPort, "10200");
    assert.equal(config.services.probeMode, "native");
    assert.equal(loadConfig({ env: { MCR_PROBE_MODE: "docker" }, mcrDir }).services.probeMode, "docker");
    assert.equal(loadConfig({ env: { MCR_PROBE_MODE: "other" }, mcrDir }).services.probeMode, "native");
  });

  test("services configuration rejects URLs with credentials", () => {
    const config = loadConfig({ env: { DOZZLE_URL: "https://reader:canary-secret-77@example.invalid/", OLLAMA_BASE_URL: "http://user:canary-secret-78@localhost:11434" }, mcrDir });
    assert.equal(config.services.dozzleUrl, "");
    assert.equal(config.services.ollamaBaseUrl, "");
    const json = JSON.stringify(config);
    assert.equal(json.includes("canary-secret-77"), false);
    assert.equal(json.includes("canary-secret-78"), false);
  });

  test("invalid MCR_PROBE_HOST falls back to 127.0.0.1", () => {
    const config = loadConfig({ env: { MCR_PROBE_HOST: "bad host!" }, mcrDir });
    assert.equal(config.services.probeHost, "127.0.0.1");
  });
});

describe("service probe modes from runtime configuration", () => {
  const service = (config, id) => buildServices(config).find((item) => item.id === id);

  test("native mode probes host services through loopback ports", () => {
    const config = loadConfig({
      env: {
        MCR_PORT: "10290",
        MCR_PROBE_MODE: "native",
        MCR_PROBE_HOST: "127.0.0.1",
        CADDY_PORT: "10210",
        MAILER_WEB_PORT: "10225",
        OLLAMA_BASE_URL: "http://localhost:11434",
      },
      mcrDir,
    });

    assert.equal(config.services.probeMode, "native");
    assert.equal(config.services.probeHost, "127.0.0.1");
    assert.equal(service(config, "mail").probe, "http://127.0.0.1:10225/");
    assert.equal(service(config, "ollama").probe, "http://127.0.0.1:11434/api/version");
  });

  test("Docker mode uses container DNS for stack services and the mapped host for host services", () => {
    const config = loadConfig({
      env: {
        MCR_PORT: "10290",
        MCR_PROBE_MODE: "docker",
        MCR_PROBE_HOST: "host.docker.internal",
        CADDY_PORT: "10210",
        MAILER_WEB_PORT: "10225",
        OLLAMA_BASE_URL: "http://localhost:11434",
      },
      mcrDir,
    });

    assert.equal(config.services.probeMode, "docker");
    assert.equal(config.services.probeHost, "host.docker.internal");
    assert.equal(service(config, "website").probe, "https://caddy:8443/en");
    assert.equal(service(config, "mail").probe, "http://mailer:8025/");
    assert.equal(service(config, "ollama").probe, "http://host.docker.internal:11434/api/version");
  });
});

describe("Project root and allowed keys", () => {
  test("MCR_PROJECT_ROOT comes only from the environment, not from .env", () => {
    const other = tempDir();
    writeEnv(`MCR_PROJECT_ROOT=${other}\n`);
    assert.equal(loadConfig({ env: {}, mcrDir }).projectRoot, root);
    assert.equal(loadConfig({ env: { MCR_PROJECT_ROOT: other }, mcrDir }).projectRoot, other);
  });

  test("keys outside the list in .env are ignored", () => {
    writeEnv("MCR_PORT=16001\nSOMETHING_ELSE=ignored-config-canary-602\nMCR_DATA_DIR=/tmp/mcr-data-from-file\n");
    const config = loadConfig({ env: {}, mcrDir });
    assert.equal(config.port, 16001);
    assert.equal(config.dataDir, "/tmp/mcr-data-from-file");
    assert.equal(Object.keys(config).includes("SOMETHING_ELSE"), false);
    assert.equal(JSON.stringify(config).includes("ignored-config-canary-602"), false);
  });

  test("MCR_APPROVERS is a list of logins; invalid entries are dropped, bots never count", () => {
    writeEnv("MCR_APPROVERS=bassix, adam ,codex-bot,bad login,\n");
    assert.deepEqual([...loadConfig({ env: {}, mcrDir }).approvers], ["bassix", "adam"]);
    assert.deepEqual([...loadConfig({ env: { MCR_APPROVERS: "" }, mcrDir: join(tempDir(), "mcr") }).approvers], []);
  });

  test("MCR_DECISION_RELAYS reads .env and lets an environment value take precedence", () => {
    writeEnv("MCR_DECISION_RELAYS=file-bot, claude-bot\n");
    assert.deepEqual([...loadConfig({ env: {}, mcrDir }).decisionRelays], ["file-bot", "claude-bot"]);
    assert.deepEqual([...loadConfig({ env: { MCR_DECISION_RELAYS: "env-bot, relay-user" }, mcrDir }).decisionRelays], ["env-bot", "relay-user"]);
  });

  test("an explicit empty MCR_DECISION_RELAYS environment value disables .env relays", () => {
    writeEnv("MCR_DECISION_RELAYS=file-bot\n");
    assert.deepEqual([...loadConfig({ env: { MCR_DECISION_RELAYS: "" }, mcrDir }).decisionRelays], []);
  });

  test("MCR_DECISION_RELAYS trims and deduplicates valid human and bot logins", () => {
    const config = loadConfig({ env: { MCR_DECISION_RELAYS: " claude-bot, user.name,claude-bot,bad login, ,relay_2 " }, mcrDir });
    assert.deepEqual([...config.decisionRelays], ["claude-bot", "user.name", "relay_2"]);
  });

  test("decision relay config is frozen and does not expose the Gitea token", () => {
    const config = loadConfig({ env: { MCR_DECISION_RELAYS: "claude-bot", MCR_GITEA_TOKEN: "synthetic-config-token-640" }, mcrDir });
    assert.equal(Object.isFrozen(config.decisionRelays), true);
    assert.throws(() => config.decisionRelays.push("other-bot"), TypeError);
    assert.equal(JSON.stringify(config).includes("synthetic-config-token-640"), false);
  });

  test("missing project root is retained as an unavailable source path", () => {
    const missing = join(root, "does-not-exist");
    const config = loadConfig({ env: { MCR_PROJECT_ROOT: missing }, mcrDir });
    assert.equal(config.projectRoot, missing);
  });

  test("project root that is a file is retained as an unavailable source path", () => {
    const file = join(root, "file.txt");
    writeFileSync(file, "x");
    assert.equal(loadConfig({ env: { MCR_PROJECT_ROOT: file }, mcrDir }).projectRoot, file);
  });
});

describe("Tokens", () => {
  const canaries = {
    GITEA_TOKEN: "CANARY-GITEA-1",
    GITEA_TOKEN_CODEX: "CANARY-CODEX-2",
    GITEA_TOKEN_CLAUDE: "CANARY-CLAUDE-3",
    GITEA_TOKEN_OLLAMA: "CANARY-OLLAMA-4",
  };

  test("working and reviewer tokens from environment and .env appear nowhere, not even as a fallback", () => {
    writeEnv(Object.entries(canaries).map(([key, value]) => `${key}=${value}-FILE`).join("\n") + "\nGITEA_URL=https://git.example.test\n");
    const config = loadConfig({ env: canaries, mcrDir });
    const json = JSON.stringify(config);
    for (const value of Object.values(canaries)) assert.equal(json.includes(value), false, value);
    assert.equal(json.includes("-FILE"), false);
    assert.equal(config.gitea.token, null);
    assert.match(config.gitea.unavailableReason, /read token/);
  });

  test("the Claude work token is readable only as config.workbench.pullToken, not enumerable and not in JSON", () => {
    const config = loadConfig({ env: { ...canaries, GITEA_URL: "https://git.example.test" }, mcrDir });
    assert.equal(config.workbench.pullToken, "CANARY-CLAUDE-3");
    assert.deepEqual(Object.keys(config.workbench), []);
    assert.equal(JSON.stringify(config).includes("CANARY-CLAUDE-3"), false);
    assert.equal(config.gitea.token, null, "never the read token");
  });

  test("MCR_GITEA_TOKEN is readable via config.gitea.token, but not enumerable and not in JSON", () => {
    const config = loadConfig({ env: { ...canaries, MCR_GITEA_TOKEN: "CANARY-MCR-5", GITEA_URL: "https://git.example.test" }, mcrDir });
    assert.equal(config.gitea.token, "CANARY-MCR-5");
    assert.equal(Object.keys(config.gitea).includes("token"), false);
    assert.equal(Object.getOwnPropertyDescriptor(config.gitea, "token").enumerable, false);
    const json = JSON.stringify(config);
    assert.equal(json.includes("CANARY-MCR-5"), false);
    for (const value of Object.values(canaries)) assert.equal(json.includes(value), false);
    assert.equal(config.gitea.unavailableReason, null);
    assert.equal(config.gitea.url, "https://git.example.test");
  });

  test("MCR_GITEA_TOKEN from .env is read and stays invisible in JSON", () => {
    writeEnv("MCR_GITEA_TOKEN=CANARY-MCR-6\nGITEA_URL=https://git.example.test\n");
    const config = loadConfig({ env: {}, mcrDir });
    assert.equal(config.gitea.token, "CANARY-MCR-6");
    assert.equal(JSON.stringify(config).includes("CANARY-MCR-6"), false);
  });

  test("missing token: Gitea is unavailable with a hint about the read token", () => {
    const config = loadConfig({ env: { GITEA_URL: "https://git.example.test" }, mcrDir });
    assert.equal(config.gitea.token, null);
    assert.match(config.gitea.unavailableReason, /read token/);
  });
});

describe("GITEA_URL", () => {
  test("http:// is rejected (url null, reason given)", () => {
    const config = loadConfig({ env: { GITEA_URL: "http://git.example.test", MCR_GITEA_TOKEN: "synthetic-read-token" }, mcrDir });
    assert.equal(config.gitea.url, null);
    assert.match(config.gitea.unavailableReason, /https/);
  });

  test("credentials in the address are rejected", () => {
    for (const raw of ["https://user:pass@git.example.test", "https://user@git.example.test"]) {
      const config = loadConfig({ env: { GITEA_URL: raw, MCR_GITEA_TOKEN: "synthetic-read-token" }, mcrDir });
      assert.equal(config.gitea.url, null, raw);
      assert.equal(JSON.stringify(config).includes("pass"), false);
    }
  });

  test("invalid or missing address yields url null", () => {
    assert.equal(loadConfig({ env: { GITEA_URL: "not a url", MCR_GITEA_TOKEN: "synthetic-read-token" }, mcrDir }).gitea.url, null);
    assert.equal(loadConfig({ env: { MCR_GITEA_TOKEN: "synthetic-read-token" }, mcrDir }).gitea.url, null);
  });

  test("valid https address is reduced to the origin", () => {
    const config = loadConfig({ env: { GITEA_URL: "https://git.example.test:3000/path/?q=1", MCR_GITEA_TOKEN: "synthetic-read-token" }, mcrDir });
    assert.equal(config.gitea.url, "https://git.example.test:3000");
  });
});

describe("Numbers and names", () => {
  test("invalid MCR_PORT throws ConfigError", () => {
    for (const port of ["abc", "80", "70000", "1.5", "-1"]) {
      assert.throws(() => loadConfig({ env: { MCR_PORT: port }, mcrDir }), ConfigError, port);
    }
  });

  test("invalid MCR_SOURCE_INTERVAL throws ConfigError", () => {
    for (const value of ["0", "4", "3601", "x"]) {
      assert.throws(() => loadConfig({ env: { MCR_SOURCE_INTERVAL: value }, mcrDir }), ConfigError, value);
    }
  });

  test("invalid GITEA_OWNER or GITEA_REPO throws ConfigError", () => {
    assert.throws(() => loadConfig({ env: { GITEA_OWNER: "../evil" }, mcrDir }), ConfigError);
    assert.throws(() => loadConfig({ env: { GITEA_REPO: "a b" }, mcrDir }), ConfigError);
  });

  test("quotes in .env are stripped", () => {
    writeEnv('MCR_PORT="16002"\nGITEA_OWNER=\'quoted\'\n');
    const config = loadConfig({ env: {}, mcrDir });
    assert.equal(config.port, 16002);
    assert.equal(config.gitea.owner, "quoted");
  });

  test("the configuration is frozen", () => {
    const config = loadConfig({ env: {}, mcrDir });
    assert.equal(Object.isFrozen(config), true);
    assert.equal(Object.isFrozen(config.gitea), true);
  });

  test("unreadable .env is skipped and reported via envFileSkipped", () => {
    if (process.getuid?.() === 0) return; // root can read any file
    const envFile = join(root, ".env");
    writeFileSync(envFile, "MCR_PORT=16003\n");
    try {
      chmodSync(envFile, 0o000);
      const config = loadConfig({ env: { MCR_PORT: "17000" }, mcrDir });
      assert.equal(config.port, 17000);
      assert.match(config.envFileSkipped, /EACCES|EPERM/);
    } finally {
      chmodSync(envFile, 0o600);
    }
  });
});


describe("storage-safe configured credentials", () => {
  test("rejects unsupported short and marker-colliding read/work tokens without echoing their values", () => {
    for (const key of ["MCR_GITEA_TOKEN", "GITEA_TOKEN_CLAUDE"]) {
      for (const raw of ["s", "short-7", "REDACTED", "[REDACTED]"]) {
        for (const fromFile of [false, true]) {
          writeEnv(fromFile ? `${key}=${raw}\n` : "");
          assert.throws(() => loadConfig({ env: fromFile ? {} : { [key]: raw }, mcrDir }), (error) => error instanceof ConfigError && error.message === `${key} must have at least 8 characters and must not be part of the redaction marker`);
        }
      }
    }
  });
  test("accepts boundary-length opaque tokens privately and treats missing tokens as unavailable", () => {
    const token = "eight643";
    const c = loadConfig({ env: { MCR_GITEA_TOKEN: token, GITEA_TOKEN_CLAUDE: token }, mcrDir });
    assert.equal(c.gitea.token, token);
    assert.equal(c.workbench.pullToken, token);
    assert.equal(JSON.stringify(c).includes(token), false);
    assert.equal(loadConfig({ env: {}, mcrDir }).gitea.token, null);
  });
});
