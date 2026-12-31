// CLI of the registry helper (#941): ensures one active account per role (admin, editorial, contact) in a non-production
// environment and registers it in the private QA registry. Passwords are never printed.
//   node mcr/tools/ensure-role-accounts.mjs --registry <absolute path> --environment <local-native|local-docker|dev|stage>
//        --runtime <native|docker:<container>|exec:<command>> [--repair] [--rotate] [--roles admin,editorial,contact]
// `native` runs bin/dev-native-console.sh, `docker:<container>` runs `docker exec -i <container> php bin/console`;
// `exec:<command>` is the test hook and is refused unless MCR_ENSURE_ALLOW_EXEC_RUNTIME=1 (the command receives the console arguments). Production is not an environment.
// Persona mailboxes (#1668, docs/docker.md): --persona-operation provision|check --opt-in [--env-file <file> |
// --ssh <host> --installation <dir> | --ssh <host> --stack-dir <dir>]
// ensures the roles, applies their addresses and mailbox passwords to the sink, checks SMTP/IMAP and only then registers them.
import { ensureRoleAccounts, findEntry, NoAnswer, registerMailAccount, registerPersonaMailAccounts, ENVIRONMENTS } from "../server/qa-registry.mjs";
import { spawn, spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, constants, existsSync, fchmodSync, fsyncSync, mkdirSync, openSync, readFileSync, realpathSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = join(dirname(fileURLToPath(import.meta.url)), "..", "..");
// The starter's own containers stay bound to their environment; any other project container is named by the shell wrapper,
// which derives it from the project (#1083), and only has to look like a stack's PHP container.
const CONTAINERS = { basic_php: "local-docker", "basic-dev_php": "dev", "basic-stage_php": "stage" };
const PROJECT_CONTAINER = /^[a-z0-9][a-z0-9_-]{0,39}_php$/;
// A project container keeps its environment: dev never reaches a -stage stack, stage never a -dev one, and no -prod stack.
const WRONG_ENV = { "local-native": /-(dev|stage|prod[a-z0-9_-]*)_php$/,
  "local-docker": /-(dev|stage|prod[a-z0-9_-]*)_php$/,
  dev: /-(stage|prod[a-z0-9_-]*)_php$/, stage: /-(dev|prod[a-z0-9_-]*)_php$/ };
// Environment keys of the three mailboxes (.env.dist); the native stack keeps the same keys in var/dev-native.personas.
const PERSONA_KEYS = { admin: "MAIL_PERSONA_ADMIN", editorial: "MAIL_PERSONA_EDITORIAL", contact: "MAIL_PERSONA_CONTACT" };
// Safe without quoting in .env, in Compose interpolation and in the user part of the sink DSN.
const SAFE_ADDRESS = /^[A-Za-z0-9._+-]{1,64}@[A-Za-z0-9-]{1,63}(\.[A-Za-z0-9-]{1,63}){1,4}$/;
const SAFE_PASSWORD = /^[A-Za-z0-9._~-]{16,128}$/;
const NATIVE_STATE = join(root, "var", "dev-native.personas");

// Both descriptors are private pipes. Child diagnostics are discarded: they may contain credentials.
function personaHelper(operation, config, input) {
  return new Promise((resolve, reject) => {
    const child = spawn("python3", ["-B", join(root, "bin/lib/persona-mail.py"), operation], {
      stdio: ["pipe", "pipe", "ignore", "pipe", "pipe"],
      env: { PATH: process.env.PATH, PYTHONDONTWRITEBYTECODE: "1" }, timeout: 65000,
    });
    const outputs = [[], []];
    let size = 0;
    for (const [i, stream] of [child.stdout, child.stdio[4]].entries()) stream.on("data", (chunk) => {
      size += chunk.length;
      if (size > 32768) child.kill();
      else outputs[i].push(chunk);
    });
    child.on("error", () => reject(new Error("persona helper unavailable")));
    child.on("close", (code) => {
      try {
        if (size > 32768 || (code !== 0 && operation === "prepare")) throw new Error();
        // A failed check still prints its fixed result code; callers compare the code, never the exit status alone.
        resolve(JSON.parse(Buffer.concat(outputs[operation === "prepare" ? 1 : 0]).toString("utf8")));
      } catch { reject(new Error("persona preparation or protocol check failed")); }
    });
    for (const stream of [child.stdin, child.stdio[3]]) stream.on("error", () => {});
    child.stdio[3].end(JSON.stringify(config));
    child.stdin.end(JSON.stringify(input));
  });
}

/** Adoption point of the provisioning chain. adapter.apply consumes private intent, writes the proven settings where the
 * stack keeps them and returns true; probe runs the shared checker where the sink is reachable. QA's explicit check
 * sends synthetic messages but never publishes registry entries.
 */
export async function operatePersonaMailAccounts({ registry, environment, runtime, ensured, passwords,
  config, optIn = false, rotate = false, operation = "provision", adapter, probe = personaHelper }) {
  if (optIn !== true || !["provision", "check"].includes(operation)) throw new Error("explicit persona opt-in and operation are required");
  if (!ENVIRONMENTS.includes(environment) || config?.environment !== environment) throw new Error("persona environment mismatch");
  consoleRunner(runtime ?? "", environment); // Preserve the existing environment/container binding.
  if (!adapter || adapter.environment !== environment || adapter.runtime !== runtime
    || typeof adapter.apply !== "function") throw new Error("a persona adapter bound to this environment and runtime is required");
  return registerPersonaMailAccounts({ registry, environment, ensured, passwords, publish: operation === "provision", rotate: rotate && operation === "provision",
    provisionAndCheck: async (batch) => {
      const personas = Object.fromEntries(batch.map((a) => [a.role, a.username]));
      // Always replace identity input with findEntry's actual successful ensures.
      const effective = { ...config, personas };
      const intent = await personaHelper("prepare", effective, batch);
      if (operation === "provision" && await adapter.apply(intent) !== true) throw new Error("persona provisioning failed");
      const secrets = Object.fromEntries(batch.map((a) => [a.role, { smtp: a.password, imap: a.password }]));
      const protocol = await probe(operation === "check" ? "contract" : "readiness", effective, secrets);
      if (protocol?.code !== (operation === "check" ? "CONTRACT_PROTOCOL_OK" : "READINESS_OK")) throw new Error("persona protocol check failed");
      return { provisioned: true, protocol };
    },
  });
}

/** Values of an environment file like bin/_project.sh reads them: never sourced, the last assignment wins. */
function readEnvFile(file) {
  const values = new Map();
  for (const line of readFileSync(file, "utf8").split(/\r?\n/)) {
    const match = /^(?:export\s+)?([A-Z_][A-Z0-9_]*)=(.*)$/.exec(line);
    if (!match) continue;
    const raw = match[2];
    values.set(match[1], /^(["']).*\1$/.test(raw) ? raw.slice(1, -1) : raw.replace(/\s+#.*$/, "").trimEnd());
  }
  return values;
}

function port(values, key, fallback) {
  const value = values.get(key) || fallback;
  if (!/^[0-9]{1,5}$/.test(value) || Number(value) < 1024 || Number(value) > 65535) throw new Error(`${key} is not a usable port`);
  return Number(value);
}

// A staging host publishes no SMTP port: the checker reaches the sink container on its own non-internal network.
function containerAddress(container) {
  const result = spawnSync("docker", ["inspect", "--format", "{{json .NetworkSettings.Networks}}", container], { encoding: "utf8", timeout: 15000 });
  if (result.status !== 0) throw new Error(`the sink container ${container} is not running`);
  const networks = Object.entries(JSON.parse(result.stdout || "{}")).sort(([a], [b]) => Number(b.endsWith("_external")) - Number(a.endsWith("_external")));
  const address = networks.map(([, n]) => n?.IPAddress).find((ip) => /^(10|172\.(1[6-9]|2[0-9]|3[01])|192\.168)\./.test(ip ?? ""));
  if (!address) throw new Error(`the sink container ${container} has no private IPv4 address`);
  return address;
}

/** Environment-owned endpoints of the sink, the bounds the checker admits (never taken from a saved account or registry). */
function sinkConfig(environment, values) {
  let smtp;
  let imap;
  const loopback = (p) => ({ host: "127.0.0.1", address: "127.0.0.1", port: p, encryption: "none" });
  if (environment === "local-native") {
    [smtp, imap] = [loopback(port(values, "NATIVE_MAILER_SMTP_PORT", "10251")), loopback(port(values, "NATIVE_MAILER_IMAP_PORT", "10254"))];
  } else if ((values.get("DOCKER_MODE") || "prod") === "dev") {
    [smtp, imap] = [loopback(port(values, "MAILER_SMTP_PORT", "10226")), loopback(port(values, "MAILER_IMAP_PORT", "10227"))];
  } else if (values.get("DOCKER_MODE") === "staging") {
    const app = values.get("APP_NAME") ?? "";
    if (!/^[a-z0-9][a-z0-9_-]{0,39}$/.test(app)) throw new Error("APP_NAME is not a valid project name");
    const address = containerAddress(`${app}_mailer`);
    [smtp, imap] = [{ host: "mailer", address, port: 1025, encryption: "none" }, { host: "mailer", address, port: 1143, encryption: "none" }];
  } else throw new Error("persona mailboxes need DOCKER_MODE dev or staging");
  return { environment, smtp, imap, bounds: { smtp: { ...smtp }, imap: { ...imap } }, catch_all: "admin" };
}

/** True when every mailbox is registered and the stack holds other values: a rotation written to the host, not yet registered. */
export function pendingRotation({ stack, accounts, environment }) {
  const roles = Object.keys(PERSONA_KEYS);
  const registered = roles.map((role) => accounts.find((a) => a.id === `mail-imap-${role}-${environment}`)?.password);
  return Boolean(stack) && registered.every((p) => typeof p === "string") && roles.some((role, i) => stack[role] !== registered[i]);
}

/**
 * Mailbox passwords of one pass (#2057): {passwords, adopted}. Without rotation the registry's credentials win over the
 * stack's, new ones are generated only when neither exists. With rotation all three mailboxes must be registered (otherwise it
 * is refused) and new ones are generated (adopted: false), unless
 * the stack already holds different values than the registry: those are adopted (adopted: true), which is the expected
 * second pass after a redeploy, but also what a hand-edited or restored environment file looks like; the caller says so.
 */
export function mailboxPasswords({ rotate, stack, accounts, environment, generate = () => randomBytes(16).toString("hex") }) {
  const roles = Object.keys(PERSONA_KEYS);
  const fresh = () => Object.fromEntries(roles.map((role) => [role, generate()]));
  if (!rotate) return { passwords: stack ?? fresh(), adopted: false };
  const registered = roles.map((role) => accounts.find((a) => a.id === `mail-imap-${role}-${environment}`)?.password);
  // Nothing, or only some mailboxes, registered means there is nothing to rotate: refuse, never report old passwords as rotated.
  if (!registered.every((p) => typeof p === "string")) throw new Error("nothing to rotate: not every persona mailbox is registered; provision them first without --rotate");
  return pendingRotation({ stack, accounts, environment }) ? { passwords: stack, adopted: true } : { passwords: fresh(), adopted: false };
}

function currentPasswords(values) {
  const passwords = Object.fromEntries(Object.entries(PERSONA_KEYS).map(([role, key]) => [role, values.get(`${key}_PASSWORD`) ?? ""]));
  return Object.values(passwords).every((p) => SAFE_PASSWORD.test(p)) ? passwords : null;
}

function onDisk(path) {
  const descriptor = openSync(path, constants.O_RDONLY);
  try { fsyncSync(descriptor); } finally { closeSync(descriptor); }
}

function archiveEnvironment(file, original) {
  const directory = join(dirname(file), ".archive");
  mkdirSync(directory, { recursive: true, mode: 0o700 });
  const folder = openSync(directory, constants.O_RDONLY | constants.O_DIRECTORY | constants.O_NOFOLLOW);
  try { fchmodSync(folder, 0o700); } finally { closeSync(folder); }

  const stamp = new Date().toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
  const backup = join(directory, `${stamp}-env`);
  // A second write in the same second must never replace the first backup.
  const descriptor = openSync(backup, "wx", 0o600);
  try {
    fchmodSync(descriptor, 0o600);
    writeFileSync(descriptor, original);
  } finally { closeSync(descriptor); }
  // Both on the disk before the file itself is emptied: a power failure then leaves at worst a damaged .env with a whole backup beside it.
  onDisk(backup);
  onDisk(directory);
  onDisk(dirname(directory)); // the first backup has made .archive itself
  // stdout carries the private host protocol. The operator sees stderr over SSH too.
  console.error(`Environment backup: ${backup}`);
}

/** Writes the keys in place (a linked worktree's .env is a symlink); a private backup precedes every change. */
function writeKeys(file, wanted, { append = false } = {}) {
  const original = readFileSync(file);
  const before = original.toString("utf8");
  const seen = new Set();
  let after = before.split("\n").map((line) => {
    const key = /^(?:export\s+)?([A-Z_][A-Z0-9_]*)=/.exec(line)?.[1];
    if (!key || !(key in wanted)) return line;
    seen.add(key);
    return `${key}=${wanted[key]}`;
  }).join("\n");
  const missing = Object.keys(wanted).filter((key) => !seen.has(key));
  if (missing.length > 0 && !append) throw new Error(`the environment file lacks ${missing.join(", ")}; run bin/env-check.sh --sync first`);
  if (missing.length > 0) after = `${after.replace(/\n*$/, "\n")}# Persona mailboxes (#1668, docs/docker.md)\n${missing.map((key) => `${key}=${wanted[key]}\n`).join("")}`;
  if (after === before) return false;
  archiveEnvironment(file, original);
  writeFileSync(file, after);
  onDisk(file);
  return true;
}

/** The native stack's own private state (like var/dev-native.secret): replaced atomically, owner-only. */
function writeNativeState(wanted) {
  const content = Object.entries(wanted).map(([key, value]) => `${key}=${value}\n`).join("");
  if (existsSync(NATIVE_STATE) && readFileSync(NATIVE_STATE, "utf8") === content) return false;
  mkdirSync(dirname(NATIVE_STATE), { recursive: true, mode: 0o700 });
  const temp = `${NATIVE_STATE}.${randomBytes(8).toString("hex")}.tmp`;
  const descriptor = openSync(temp, constants.O_WRONLY | constants.O_CREAT | constants.O_EXCL, 0o600);
  try { fchmodSync(descriptor, 0o600); writeFileSync(descriptor, content); } finally { closeSync(descriptor); }
  renameSync(temp, NATIVE_STATE);
  return true;
}

function validateUsers(environment, intent) {
  const users = intent?.users;
  if (intent?.environment !== environment || !Array.isArray(users) || users.length !== 3
    || users.map((u) => u?.role).join() !== Object.keys(PERSONA_KEYS).join()
    || users.some((u) => !SAFE_ADDRESS.test(u.username ?? "") || !SAFE_PASSWORD.test(u.password ?? ""))
    || new Set(users.map((u) => u.username.toLowerCase())).size !== 3) throw new Error("persona intent rejected (addresses or mailbox passwords outside the safe set)");
  return users;
}

// The local Docker stack is recreated exactly like make up selects it; CD hosts keep their deploy environment, so a
// changed host .env is applied by a redeploy of the current release, never by an ad-hoc Compose call.
function recreateLocalStack(envFile) {
  const script = 'set -e; . "$1/bin/_docker.sh" --env-file "$2" --; if [ "$DOCKER_MODE" = dev ]; then APP_COMMIT=$(git -C "$PROJECT_DIR" rev-parse --short=12 HEAD 2>/dev/null) || APP_COMMIT=dev; export APP_COMMIT; fi; dc up -d --no-build --wait --wait-timeout 180 mailer php worker';
  const result = spawnSync("bash", ["-c", script, "persona-apply", root, envFile], { stdio: ["ignore", "ignore", "inherit"], timeout: 300000 });
  if (result.status !== 0) throw new Error("the mailer, php and worker services could not be recreated");
}

/** Host half: runs where the stack and its environment file live (locally, or on a CD host through ssh). */
export async function hostOperation(operation, { environment, envFile }, input) {
  if (!ENVIRONMENTS.includes(environment)) throw new Error("persona environment mismatch");
  if (environment !== "local-native" && !(typeof envFile === "string" && envFile.startsWith("/") && existsSync(envFile))) throw new Error("an absolute --env-file is required");
  // Native development reads its ports like bin/dev-native.sh: the given file, else the checkout's .env, else the template.
  const nativeEnv = [envFile, join(root, ".env"), join(root, ".env.dist")].find((file) => file && existsSync(file));
  const envValues = readEnvFile(environment === "local-native" ? nativeEnv : envFile);
  const state = environment === "local-native" ? NATIVE_STATE : envFile;
  const stateValues = existsSync(state) ? readEnvFile(state) : new Map();
  if (operation === "config") return { config: sinkConfig(environment, envValues), passwords: currentPasswords(stateValues) };
  if (operation === "check") {
    if (!["readiness", "contract"].includes(input?.operation)) throw new Error("unknown check");
    return personaHelper(input.operation, { ...sinkConfig(environment, envValues), personas: input.personas }, input.secrets);
  }
  if (operation !== "apply") throw new Error("unknown host operation");
  const users = validateUsers(environment, input);
  const wanted = environment === "local-native" ? {} : { MAIL_PERSONAS: "1" };
  for (const user of users) Object.assign(wanted, { [PERSONA_KEYS[user.role]]: user.username, [`${PERSONA_KEYS[user.role]}_PASSWORD`]: user.password });
  if (environment === "local-docker" && Object.keys(wanted).some((key) => !envValues.has(key))) {
    // A local installation from before #1668 first receives the template keys in their order (MAIL_PERSONAS arrives as
    // 0 and is set below), so make up's strict key check still passes. A CD host's .env only gains the persona keys.
    if (spawnSync("bash", [join(root, "bin/env-check.sh"), "--sync", envFile], { stdio: ["ignore", "ignore", "inherit"] }).status !== 0
      && Object.keys(wanted).some((key) => !readEnvFile(envFile).has(key))) throw new Error("the environment file could not be synchronised with .env.dist");
  }
  const changed = environment === "local-native" ? writeNativeState(wanted) : writeKeys(envFile, wanted, { append: environment !== "local-docker" });
  // Unchanged settings never restart a running stack; a stopped or stale sink then fails the readiness check visibly.
  if (!changed) return { code: "APPLIED" };
  if (environment === "local-docker") { recreateLocalStack(envFile); return { code: "APPLIED" }; }
  return { code: environment === "local-native" ? "RESTART_REQUIRED" : "REDEPLOY_REQUIRED" };
}

/** What the operator reads when a role has no working account: the row of OUTCOMES, once for all roles it concerns. */
export function explainProblems(results, { repair = false, rotate = false } = {}) {
  const problems = Map.groupBy(results.filter(({ reason }) => reason), ({ reason }) => reason);
  return [...problems.values()].map((group) => {
    const [{ status, reason, next, repair: helps }] = group;
    // A repair that was tried is not offered again; --rotate does not repair, also when both were given. The hint names the
    // command, because setup hooks and bin/mail-accounts.sh print these lines too and have no such option.
    const hint = helps && (rotate || !repair) ? `Run bin/ensure-role-accounts.sh for this environment with --repair${rotate ? " and without --rotate" : ""}.` : next;
    return `${status === "failed" ? "Failed" : "Refused"} for ${group.map(({ role }) => role).join(", ")}: ${reason}${hint ? ` ${hint}` : ""}`;
  });
}

function parse(argv) {
  const options = { repair: false };
  for (let i = 0; i < argv.length; i += 1) {
    const flag = argv[i];
    if (flag === "--repair") options.repair = true;
    else if (flag === "--rotate") options.rotate = true;
    else if (flag === "--opt-in") options.optIn = true;
    else if (flag === "--register-mail") options.mail = true;
    else if (["--registry", "--environment", "--runtime", "--roles", "--persona-operation", "--env-file", "--ssh", "--stack-dir", "--installation", "--host-operation"].includes(flag) && i + 1 < argv.length) options[flag.slice(2)] = argv[++i];
    else throw new Error("unknown or incomplete option");
  }
  return options;
}

function consoleSpawn(runtime, environment) {
  let command;
  let prefix;
  if (runtime === "native") {
    if (environment !== "local-native") throw new Error("the native runtime is the local-native environment");
    [command, prefix] = [join(root, "bin", "dev-native-console.sh"), []];
  } else if (runtime.startsWith("docker:")) {
    const container = runtime.slice(7);
    if (container in CONTAINERS ? CONTAINERS[container] !== environment : !PROJECT_CONTAINER.test(container) || WRONG_ENV[environment]?.test(container)) throw new Error(`container ${container} does not belong to environment ${environment}`);
    [command, prefix] = ["docker", ["exec", "-i", container, "php", "bin/console"]];
  } else if (runtime.startsWith("exec:")) {
    // A free command has no environment binding: it exists for the self-tests only and needs their explicit variable.
    if (process.env.MCR_ENSURE_ALLOW_EXEC_RUNTIME !== "1") throw new Error("the exec runtime is for self-tests only");
    [command, prefix] = [runtime.slice(5), []];
  } else throw new Error("runtime must be native, docker:<container> or exec:<command>");
  return (args, stdin) => new Promise((resolve, reject) => {
    const child = spawn(command, [...prefix, ...args, "--no-ansi", "--no-interaction"], { stdio: ["pipe", "pipe", "ignore"], cwd: root });
    let out = "";
    child.stdout.on("data", (chunk) => { if (out.length < 16384) out += chunk; });
    child.on("error", () => reject(new Error("the console command could not be started")));
    child.on("close", (code) => resolve({ code, out }));
    child.stdin.on("error", () => {});
    child.stdin.end(stdin === undefined ? "" : `${stdin}\n`);
  });
}

function consoleRunner(runtime, environment) {
  const run = consoleSpawn(runtime, environment);
  return async (args, stdin) => {
    const silent = () => new NoAnswer(`the account command gave no answer (${runtime.split(":", 2).join(":")}); is the stack running and up to date?`);
    const { out } = await run(["app:staff:ensure", ...args], stdin).catch(() => { throw silent(); });
    const line = out.trim().split(/\r?\n/).filter((l) => l.startsWith("{")).pop();
    try { return JSON.parse(line); } catch { throw silent(); }
  };
}

// The host half runs this same file: locally with the given environment file, or on a CD host from its current release. Where the
// .env belongs to root (#2095) the installed bin/deploy-persona.sh starts it; the request is a line on stdin, never an argument.
function hostRunner({ environment, envFile, ssh, stackDir, installation, stack }) {
  return (operation, input) => new Promise((resolve, reject) => {
    const args = ["--host-operation", operation, "--environment", environment, ...(envFile || ssh ? ["--env-file", ssh ? `${stackDir}/.env` : envFile] : [])];
    const [command, argv] = installation
      ? ["ssh", ["-T", "-o", "BatchMode=yes", ssh, "--", "sudo", "-n", "--", `${installation}/deploy-persona.sh`]]
      : ssh
      ? ["ssh", ["-T", "-o", "BatchMode=yes", ssh, "--", "node", `${stackDir}/current/mcr/tools/ensure-role-accounts.mjs`, ...args]]
      : [process.execPath, [fileURLToPath(import.meta.url), ...args]];
    const child = spawn(command, argv, { stdio: ["pipe", "pipe", "inherit"], cwd: root });
    const chunks = [];
    let size = 0;
    child.stdout.on("data", (chunk) => { size += chunk.length; if (size <= 65536) chunks.push(chunk); else child.kill(); });
    child.on("error", () => reject(new Error("the host operation could not be started")));
    child.on("close", (code) => {
      try {
        if (code !== 0 || size > 65536) throw new Error();
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch { reject(new Error(`the host operation ${operation} failed`)); }
    });
    child.stdin.on("error", () => {});
    child.stdin.end(`${installation ? `persona ${operation} ${environment} ${stack}\n` : ""}${input === undefined ? "" : JSON.stringify(input)}`);
  });
}

async function personaOperation(options) {
  const operation = options["persona-operation"];
  if (!options.optIn || !["provision", "check"].includes(operation)) throw new Error("explicit persona opt-in and operation are required");
  const environment = options.environment;
  if (!ENVIRONMENTS.includes(environment)) throw new Error("persona environment mismatch");
  consoleSpawn(options.runtime ?? "", environment); // binding first: no host or registry access for a foreign container
  if (!options.registry) throw new Error("--registry is required");
  const stack = /^docker:([a-z0-9][a-z0-9_-]{0,39})_php$/.exec(options.runtime ?? "")?.[1];
  if (options.ssh !== undefined) {
    const places = [options["stack-dir"], options.installation].filter((place) => place !== undefined);
    if (!["dev", "stage"].includes(environment) || !/^[A-Za-z0-9][A-Za-z0-9._@-]{0,99}$/.test(options.ssh)
      || places.length !== 1 || !/^\/[A-Za-z0-9._/-]{1,200}$/.test(places[0]) || options["env-file"]) throw new Error("--ssh needs dev or stage, an absolute --stack-dir or --installation and no --env-file");
    if (options.installation !== undefined && stack === undefined) throw new Error("--installation needs the runtime docker:<stack>_php");
  } else if (options.installation !== undefined) throw new Error("--installation needs --ssh");
  else if (environment !== "local-native" && !options["env-file"]) throw new Error("--env-file is required");
  const registry = resolve(options.registry);
  const host = hostRunner({ environment, envFile: options["env-file"] && resolve(options["env-file"]), ssh: options.ssh, stackDir: options["stack-dir"], installation: options.installation, stack });
  const runConsole = consoleRunner(options.runtime, environment);
  const state = await host("config");
  const ensured = await ensureRoleAccounts({ registry, environment, runConsole, createMissing: options.rotate !== true });
  const settled = ensured.filter(({ status }) => status === "rotated").map(({ role }) => role);
  const problems = explainProblems(ensured, { rotate: options.rotate });
  if (settled.length > 0) problems.push(`Settled for ${settled.join(", ")}: a rotation was still open. Run the command again.`);
  if (problems.length > 0) throw new Error(`the role accounts are not ready.\n${problems.join("\n")}`);
  // Registry credentials win over the stack's current values; new ones are generated only when neither exists, or on --rotate.
  const registered = JSON.parse(readFileSync(registry, "utf8")).accounts;
  const { passwords, adopted } = mailboxPasswords({ rotate: options.rotate === true && operation === "provision", stack: state.passwords, accounts: registered, environment });
  if (operation === "check" && pendingRotation({ stack: state.passwords, accounts: registered, environment })) {
    console.log(`Pending mailbox rotation: the host holds other mailbox passwords than the registry (they take effect with the next deploy). Run bin/mail-accounts.sh --operation provision --rotate --opt-in --environment ${environment} ... again (docs/operations.md).`);
  }
  let applied;
  const adapter = { environment, runtime: options.runtime, apply: async (intent) => {
    applied = await host("apply", intent);
    return applied?.code === "APPLIED";
  } };
  try {
    await operatePersonaMailAccounts({ registry, environment, runtime: options.runtime, ensured, passwords, config: state.config,
      optIn: true, rotate: options.rotate === true, operation, adapter, probe: (check, effective, secrets) => host("check", { operation: check, personas: effective.personas, secrets }) });
  } catch (error) {
    if (applied?.code === "REDEPLOY_REQUIRED") throw new Error(options.rotate === true
      ? "persona settings were written to the host .env; repeat the deployment of the running release (on the host: deploy-admin.sh <environment> <stack> again), then run THIS command again with --rotate (nothing registered yet; without the second run the registry goes stale with the next deploy)"
      : "persona settings were written to the host .env; repeat the deployment of the running release (on the host: deploy-admin.sh <environment> <stack> again), then run this command again (nothing registered yet)");
    if (applied?.code === "RESTART_REQUIRED") throw new Error(options.rotate === true
      ? "persona settings were written to var/dev-native.personas; restart native development, then run THIS command again with --rotate (nothing registered yet)"
      : "persona settings were written to var/dev-native.personas; restart native development, then run this command again (nothing registered yet)");
    throw error;
  }
  if (operation === "check") {
    console.log(`Persona mailbox contract passed for ${environment} (CONTRACT_PROTOCOL_OK); nothing registered, no credentials printed.`);
    return;
  }
  const { accounts } = JSON.parse(readFileSync(registry, "utf8"));
  const identities = Object.fromEntries(Object.keys(PERSONA_KEYS).map((role) => [role, findEntry(accounts, environment, role).username]));
  // The fixture-only routing operation follows successful provisioning; it never verifies IMAP or copy settings.
  const routing = await consoleSpawn(options.runtime, environment)(["app:fixtures:persona-mail", "--persona-setup"], JSON.stringify(identities));
  if (options.rotate === true) console.log(adopted
    ? "Mailbox passwords: adopted (the values the stack already held were registered; expected as the second run after a redeploy, otherwise the environment file differed from the registry)."
    : "Mailbox passwords: rotated (new passwords generated and registered).");
  console.log(`Persona mailboxes ready for ${environment}: admin, editorial and contact passed SMTP AUTH and IMAP LOGIN/LIST and are registered. No credentials printed.`);
  console.log(routing.code === 0 ? "Operator test routes now name the three personas."
    : "Operator routes unchanged: the operator data is not the untouched starter seed (kept as it is).");
  // The application's one mail account follows the sink only while no operator touched it; verified by the product itself.
  const account = await consoleSpawn(options.runtime, environment)(["app:mail:sink-account"]);
  for (const line of account.out.split(/\r?\n/)) if (/^(Mail account|Its stored SMTP verification|It uses the Admin persona login)/.test(line)) console.log(line.slice(0, 300));
  if (account.code !== 0) throw new Error("the application mail account is not verified; see the line above and Settings, Mail account");
}

if (process.argv[1] && realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url))) try {
  const options = parse(process.argv.slice(2));
  if (options["host-operation"]) {
    // Private result on a pipe to the orchestrator; never on a terminal.
    if (process.stdout.isTTY) throw new Error("the host operation writes to a pipe only");
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) { size += chunk.length; if (size > 16384) throw new Error("host input too large"); chunks.push(chunk); }
    const text = Buffer.concat(chunks).toString("utf8");
    const result = await hostOperation(options["host-operation"], { environment: options.environment, envFile: options["env-file"] }, text ? JSON.parse(text) : undefined);
    process.stdout.write(JSON.stringify(result));
  } else if (options["persona-operation"] || options.optIn) {
    await personaOperation(options);
  } else if (options.mail) {
    if (!options.registry || !["local-docker", "dev", "stage"].includes(options.environment)
      || options.runtime || options.roles || options.repair) throw new Error("invalid legacy mail registration options");
    const chunks = [];
    let size = 0;
    for await (const chunk of process.stdin) {
      size += chunk.length;
      if (size > 4096) throw new Error("mail registration input too large");
      chunks.push(chunk);
    }
    const fields = new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks)).split("\0");
    if (fields.length !== 3) throw new Error("invalid mail registration input");
    const [username, password, mailbox] = fields;
    await registerMailAccount({ registry: resolve(options.registry), environment: options.environment, username, password, mailbox });
    console.log(`Registered test IMAP metadata for ${options.environment}; other accounts preserved. No credentials printed.`);
  } else {
    if (!options.registry || !options.environment || !options.runtime) throw new Error("--registry, --environment and --runtime are required");
    if (!ENVIRONMENTS.includes(options.environment)) throw new Error(`environment must be one of ${ENVIRONMENTS.join(", ")}; production is refused`);
    const results = await ensureRoleAccounts({
      registry: options.registry, environment: options.environment, repair: options.repair, rotate: options.rotate,
      roles: options.roles ? options.roles.split(",") : undefined,
      runConsole: consoleRunner(options.runtime, options.environment),
    });
    for (const { role, status, id } of results) console.log(`${options.environment} ${role} (${id}): ${status}`);
    const problems = explainProblems(results, options);
    for (const line of problems) console.error(line);
    if (problems.length > 0) process.exitCode = 1;
  }
} catch (error) {
  console.error(`Account operation failed: ${error.message}`);
  process.exitCode = process.argv.includes("--register-mail") ? 1 : 2;
}
