// Configuration of the MCR service (plan/50-control-room/50-control-room.md, E-50-3 and E-50-4).
// Environment before the project root's `.env`; only the keys listed here are taken from `.env`.
// Working and reviewer tokens (GITEA_TOKEN*) are never read, not even as a fallback, with one exception: the
// workbench opens pull requests with GITEA_TOKEN_CLAUDE (54-workbench.md, R-54-12), kept non-enumerable.
import { existsSync, readFileSync } from "node:fs";
import { isIP } from "node:net";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { isLoopback } from "./network.mjs";
import { isMaskableSecret } from "./storage-secrets.mjs";

const MCR_DIR = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const FILE_KEYS = ["MCR_PORT", "MCR_BIND", "MCR_PUBLISH_BIND", "MCR_HOSTS", "MCR_WORKBENCH", "MCR_GITEA_TOKEN", "GITEA_TOKEN_CLAUDE", "GITEA_URL", "GITEA_OWNER", "GITEA_REPO", "MCR_SOURCE_INTERVAL", "MCR_DATA_DIR", "MCR_APPROVERS", "MCR_DECISION_RELAYS", "CADDY_PORT", "CADDY_BIND", "NGINX_PORT", "NGINX_BIND", "MAILER_WEB_PORT", "ADMINER_PORT", "PHPMYADMIN_PORT", "OLLAMA_BASE_URL", "DOZZLE_URL", "OPEN_WEBUI_URL", "MCR_PROBE_HOST", "MCR_PROBE_MODE", "MCR_DEV_BASE_URL", "MCR_STAGE_BASE_URL", "MCR_PROD_BASE_URL", "MCR_DEV_MAIL_URL", "MCR_STAGE_MAIL_URL", "DEPLOY_BASSLAB_URL_DEV", "DEPLOY_BASSLAB_URL_STAGE", "NATIVE_PUBLIC_PORT", "NATIVE_ADMIN_PORT", "SYMFONY_PORT", "NATIVE_MAILER_WEB_PORT", "PUBLIC_DEV_PORT", "ADMIN_DEV_PORT", "SSR_PORT"];
const NAME_PATTERN = /^[A-Za-z0-9._-]{1,100}$/;
const HOST_NAME_PATTERN = /^(?=.{1,253}$)[a-z0-9](?:[a-z0-9-]{0,62})(?:\.[a-z0-9](?:[a-z0-9-]{0,62}))*$/;

export class ConfigError extends Error {}

// parseEnvFile reads KEY=VALUE lines and keeps only allowed keys; quotes are stripped.
export function parseEnvFile(text) {
  const values = {};
  for (const line of text.split(/\r?\n/)) {
    const match = /^([A-Z0-9_]+)=(.*)$/.exec(line.trim());
    if (!match || !FILE_KEYS.includes(match[1])) continue;
    values[match[1]] = match[2].trim().replace(/^(["'])(.*)\1$/, "$2");
  }
  return values;
}

function integer(raw, fallback, min, max, name) {
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  if (!Number.isInteger(value) || value < min || value > max) throw new ConfigError(`${name} must be an integer from ${min} to ${max}`);
  return value;
}

function credential(raw, name) {
  if (raw === undefined || raw === null || raw === "") return null;
  if (!isMaskableSecret(raw)) throw new ConfigError(`${name} must have at least 8 characters and must not be part of the redaction marker`);
  return raw;
}

function giteaUrl(raw) {
  if (!raw) return { url: null, reason: "GITEA_URL is missing" };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { url: null, reason: "GITEA_URL is not a valid address" };
  }
  if (url.protocol !== "https:" || url.username || url.password) return { url: null, reason: "GITEA_URL must be https without credentials" };
  return { url: url.origin, reason: null };
}

// urlProtocolOnly accepts only http:// or https:// without credentials; anything else yields "" (the value is published by /api/services).
function urlProtocolOnly(raw) {
  if (!raw) return "";
  try {
    const url = new URL(raw);
    if ((url.protocol === "http:" || url.protocol === "https:") && !url.username && !url.password) return raw;
  } catch {
    // invalid URL, fall through
  }
  return "";
}

// bindAddress accepts only IP literals: 127.0.0.1 (default), 0.0.0.0, :: or one address of this host.
function bindAddress(raw, name = "MCR_BIND") {
  if (raw === undefined || raw === "") return "127.0.0.1";
  if (!isIP(raw) || raw.includes("%")) throw new ConfigError(`${name} must be an IP address (127.0.0.1, 0.0.0.0 or a LAN address)`);
  return raw;
}

// Entries are exact names or IP literals without a scheme, port or zone. No interface is implicitly trusted.
function hostNames(raw) {
  if (!raw) return [];
  const names = raw.split(",").map((name) => name.trim().toLowerCase()).filter(Boolean).map((name) => name.startsWith("[") && name.endsWith("]") ? name.slice(1, -1) : name);
  for (const name of names) {
    if (name.includes("%") || name === "0.0.0.0" || name === "::" || (!isIP(name) && !HOST_NAME_PATTERN.test(name))) throw new ConfigError("MCR_HOSTS must list concrete host names or IP addresses without schemes, ports or wildcards");
  }
  const canonical = names.map((name) => isIP(name) === 6 ? new URL(`http://[${name}]`).hostname.slice(1, -1) : name);
  if (canonical.includes("::")) throw new ConfigError("MCR_HOSTS must not contain an unspecified address");
  return [...new Set(canonical)];
}

// probeHost validates the host name or IP literal; invalid values yield "127.0.0.1".
function probeHost(raw) {
  if (!raw) return "127.0.0.1";
  if (isIP(raw)) return raw;
  if (HOST_NAME_PATTERN.test(raw)) return raw;
  return "127.0.0.1";
}

// probeMode: "docker" lets the Services page probe the stack services by their container names on the internal network;
// everything else is "native" (the probe host and the published ports).
function probeMode(raw) {
  return raw === "docker" ? "docker" : "native";
}

// approverList: logins of the humans whose comments count for decisions and approvals (E-50-4); bot accounts
// (`*-bot`) never count, invalid entries are dropped.
function approverList(raw) {
  if (!raw) return [];
  return [...new Set(raw.split(",").map((name) => name.trim()).filter((name) => NAME_PATTERN.test(name) && !name.endsWith("-bot")))];
}

// decisionRelayList allows bot logins; an explicit empty environment value disables relays.
function decisionRelayList(raw) {
  if (raw === undefined) return ["claude-bot"];
  if (raw === "") return [];
  return [...new Set(raw.split(",").map((name) => name.trim()).filter((name) => NAME_PATTERN.test(name)))];
}

// workbenchEnabled: empty or unset keeps the workbench off; only "1" switches it on.
function workbenchEnabled(raw) {
  if (raw === undefined || raw === "") return false;
  if (raw === "1") return true;
  throw new ConfigError("MCR_WORKBENCH must be empty or 1");
}

export function loadConfig({ env = process.env, mcrDir = MCR_DIR } = {}) {
  const projectStart = env.MCR_PROJECT_START || null;
  if (projectStart && (!/^\d{4}-\d{2}-\d{2}$/.test(projectStart) || !Number.isFinite(Date.parse(projectStart))
      || new Date(projectStart).toISOString().slice(0, 10) !== projectStart)) {
    throw new ConfigError("MCR_PROJECT_START must be a calendar date (YYYY-MM-DD)");
  }
  const projectRoot = resolve(env.MCR_PROJECT_ROOT || join(mcrDir, ".."));
  // The observed checkout is an input, not an installation prerequisite. Readers report its availability per source.
  const envFile = join(projectRoot, ".env");
  let fileValues = {};
  let envFileSkipped = null;
  if (existsSync(envFile)) {
    try {
      fileValues = parseEnvFile(readFileSync(envFile, "utf8"));
    } catch (error) {
      if (error.code === "EACCES" || error.code === "EPERM") {
        envFileSkipped = `unreadable (${error.code})`;
      } else {
        throw error;
      }
    }
  }
  const value = (key) => (env[key] !== undefined && env[key] !== "" ? env[key] : fileValues[key]);
  const decisionRelayValue = env.MCR_DECISION_RELAYS !== undefined ? env.MCR_DECISION_RELAYS : fileValues.MCR_DECISION_RELAYS;
  const networkValue = (key) => env[key] !== undefined ? env[key] : fileValues[key];
  const bind = bindAddress(networkValue("MCR_BIND"));
  const publishBind = bindAddress(networkValue("MCR_PUBLISH_BIND"), "MCR_PUBLISH_BIND");
  const dockerRuntime = env.MCR_QA_LOCAL_DOCKER === "1";
  const isLoopbackBind = (raw) => raw === undefined || raw === "" || isLoopback(raw);
  const edgesLoopback = [value("CADDY_BIND"), value("NGINX_BIND"), env.MCR_QA_PROXY_BIND, env.MCR_QA_NGINX_BIND].every(isLoopbackBind);
  // The container's wildcard listener is internal; the published address determines host/LAN exposure.
  const lanExposure = !isLoopback(dockerRuntime ? publishBind : bind) || !isLoopback(publishBind) || !edgesLoopback;
  const listedHosts = hostNames(networkValue("MCR_HOSTS"));
  if (lanExposure && listedHosts.length === 0) throw new ConfigError("MCR_HOSTS must explicitly list allowed names or IP addresses before enabling LAN access");
  // Preserve the existing local Docker proxy names only while every external bind is loopback.
  const hosts = dockerRuntime && !lanExposure && listedHosts.length === 0 ? ["nginx", "mcr"] : listedHosts;
  const { url, reason } = giteaUrl(value("GITEA_URL"));
  const owner = value("GITEA_OWNER") || "bassix";
  const repo = value("GITEA_REPO") || "basic";
  if (!NAME_PATTERN.test(owner) || !NAME_PATTERN.test(repo)) throw new ConfigError("GITEA_OWNER or GITEA_REPO invalid");
  const token = credential(value("MCR_GITEA_TOKEN"), "MCR_GITEA_TOKEN");
  const gitea = {
    url,
    owner,
    repo,
    unavailableReason: !token ? "no read token (MCR_GITEA_TOKEN)" : reason,
  };
  // The token is not part of the enumerable object so it never leaks into JSON output.
  Object.defineProperty(gitea, "token", { value: token, enumerable: false });
  // Only workbench/pull.mjs reads it: never enumerable, never in JSON, process arguments, storage or an agent environment.
  const workbench = {};
  Object.defineProperty(workbench, "pullToken", { value: credential(value("GITEA_TOKEN_CLAUDE"), "GITEA_TOKEN_CLAUDE"), enumerable: false });
  return Object.freeze({
    mcrDir,
    projectRoot,
    projectStart,
    frontendDir: join(mcrDir, "frontend"),
    qaAccounts: Object.freeze({ accountsFile: join(projectRoot, ".accounts.json") }),
    dataDir: resolve(value("MCR_DATA_DIR") || join(mcrDir, "var")),
    // Read-only token sources (#948). Unset directories disable the import; hostRoot is the project path as agents saw it.
    tokenSources: Object.freeze({
      codexDir: env.MCR_CODEX_SESSIONS_DIR ? resolve(env.MCR_CODEX_SESSIONS_DIR) : null,
      claudeDir: env.MCR_CLAUDE_PROJECT_DIR ? resolve(env.MCR_CLAUDE_PROJECT_DIR) : null,
      // Opt-in: empty or unset keeps the Claude worktree transcripts unread.
      claudeWorktreesDir: env.MCR_CLAUDE_WORKTREES_DIR ? resolve(env.MCR_CLAUDE_WORKTREES_DIR) : null,
      agyDir: env.MCR_AGY_CONVERSATIONS_DIR ? resolve(env.MCR_AGY_CONVERSATIONS_DIR) : null,
      hostRoot: env.MCR_HOST_PROJECT_ROOT ? resolve(env.MCR_HOST_PROJECT_ROOT) : projectRoot,
    }),
    port: integer(value("MCR_PORT"), 10290, 1024, 65535, "MCR_PORT"),
    bind,
    publishBind,
    lanExposure,
    hostNames: Object.freeze(hosts),
    intervalS: integer(value("MCR_SOURCE_INTERVAL"), 30, 5, 3600, "MCR_SOURCE_INTERVAL"),
    gitea: Object.freeze(gitea),
    services: Object.freeze({
      caddyPort: value("CADDY_PORT") || "10210",
      nginxPort: value("NGINX_PORT") || "10200",
      mailerWebPort: value("MAILER_WEB_PORT") || "",
      adminerPort: value("ADMINER_PORT") || "",
      phpmyadminPort: value("PHPMYADMIN_PORT") || "",
      mcrPort: String(integer(value("MCR_PORT"), 10290, 1024, 65535, "MCR_PORT")),
      giteaUrl: url || "",
      giteaOwner: owner,
      giteaRepo: repo,
      ollamaBaseUrl: urlProtocolOnly(value("OLLAMA_BASE_URL")),
      dozzleUrl: urlProtocolOnly(value("DOZZLE_URL")),
      openWebuiUrl: urlProtocolOnly(value("OPEN_WEBUI_URL")),
      publicDevPort: value("PUBLIC_DEV_PORT") || "10242",
      adminDevPort: value("ADMIN_DEV_PORT") || "10243",
      ssrPort: value("SSR_PORT") || "10240",
      native: Object.freeze({
        publicPort: value("NATIVE_PUBLIC_PORT") || "10252",
        adminPort: value("NATIVE_ADMIN_PORT") || "10253",
        symfonyPort: value("SYMFONY_PORT") || "10201",
        mailerWebPort: value("NATIVE_MAILER_WEB_PORT") || "10250",
      }),
      environments: Object.freeze({
        dev: value("MCR_DEV_BASE_URL") || value("DEPLOY_BASSLAB_URL_DEV") || "",
        stage: value("MCR_STAGE_BASE_URL") || value("DEPLOY_BASSLAB_URL_STAGE") || "",
        prod: value("MCR_PROD_BASE_URL") || "",
      }),
      environmentMail: Object.freeze({ dev: value("MCR_DEV_MAIL_URL") || "", stage: value("MCR_STAGE_MAIL_URL") || "" }),
      probeHost: probeHost(value("MCR_PROBE_HOST")),
      probeMode: probeMode(value("MCR_PROBE_MODE")),
    }),
    approvers: Object.freeze(approverList(value("MCR_APPROVERS"))),
    decisionRelays: Object.freeze(decisionRelayList(decisionRelayValue)),
    workbenchEnabled: workbenchEnabled(networkValue("MCR_WORKBENCH")),
    workbench: Object.freeze(workbench),
    envFileSkipped,
  });
}
