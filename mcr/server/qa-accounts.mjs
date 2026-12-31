import { constants } from "node:fs";
import { lstat, open } from "node:fs/promises";

const ROOT = "/api/qa-accounts";
const MAX_BYTES = 65536;
const COOLDOWN_MS = 60_000;
const ENVIRONMENTS = new Set(["local-native", "local-docker", "dev", "stage"]);
const WEBSITE_ROLES = new Set(["role_admin", "role_editorial", "role_contact"]);
const VALID_RESULTS = new Set(["works", "refused", "locked", "unreachable"]);
const FIELDS = new Set(["id", "environment", "label", "username", "role", "password"]);
const failure = (code) => ({ status: 503, body: { error: code } });

function readClockMs(clock) {
  const value = clock();
  return value instanceof Date ? value.getTime() : Number(value);
}

function remainingWaitSeconds(endedAt, currentMs) {
  if (endedAt === undefined) return 0;
  const elapsed = currentMs - endedAt;
  if (elapsed >= COOLDOWN_MS) return 0;
  return Math.min(60, Math.max(1, Math.ceil((COOLDOWN_MS - Math.max(0, elapsed)) / 1000)));
}

function validAccount(value) {
  if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).some((key) => !FIELDS.has(key))) return false;
  const { id, environment, label, username, role, password } = value;
  return typeof id === "string" && /^[A-Za-z0-9_-]{1,64}$/.test(id)
    && ENVIRONMENTS.has(environment)
    && typeof label === "string" && label.length > 0 && label.length <= 80 && !/[\r\n]/.test(label)
    && typeof username === "string" && username.length > 0 && username.length <= 254 && !/[\r\n]/.test(username)
    && typeof role === "string" && role.length > 0 && role.length <= 64 && !/[\r\n]/.test(role)
    && typeof password === "string" && Array.from(password).length >= 8 && Array.from(password).length <= 128 && !/[\uD800-\uDFFF]/u.test(password);
}

async function readAccounts(file) {
  let handle;
  try {
    const before = await lstat(file);
    if (!before.isFile() || (before.mode & 0o077) !== 0 || before.size > MAX_BYTES) return { error: "invalid" };
    const noFollow = constants.O_NOFOLLOW ?? 0;
    handle = await open(file, constants.O_RDONLY | noFollow | (constants.O_NONBLOCK ?? 0));
    const info = await handle.stat();
    if (!info.isFile() || info.dev !== before.dev || info.ino !== before.ino || (info.mode & 0o077) !== 0 || info.size > MAX_BYTES) return { error: "invalid" };
    const chunks = [];
    let total = 0;
    while (total <= MAX_BYTES) {
      const buffer = Buffer.alloc(Math.min(8192, MAX_BYTES + 1 - total));
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, null);
      if (!bytesRead) break;
      total += bytesRead;
      chunks.push(buffer.subarray(0, bytesRead));
    }
    if (total > MAX_BYTES) return { error: "invalid" };
    let data;
    try { data = JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(Buffer.concat(chunks))); } catch { return { error: "invalid" }; }
    if (!data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).some((key) => !["version", "accounts"].includes(key))
      || data.version !== 1 || !Array.isArray(data.accounts) || data.accounts.length > 64
      || !data.accounts.every(validAccount) || new Set(data.accounts.map(({ id }) => id)).size !== data.accounts.length) return { error: "invalid" };
    return { accounts: data.accounts };
  } catch (error) {
    return { error: error?.code === "ENOENT" ? "not_configured" : "invalid" };
  } finally {
    await handle?.close().catch(() => {});
  }
}

// Trusted internal LAN access is accepted by stakeholder decision #680. HTTP enforces the
// configured Host allowlist and exact Origin/header for explicit reveal and check requests.
export function createQaAccountsRoute({ accountsFile, targets = new Map(), signIn = null, now = null, clock = null, wait = undefined } = {}) {
  if (typeof accountsFile !== "string" || !accountsFile) throw new TypeError("accountsFile is required");
  const isQaPath = (path) => path === ROOT || path.startsWith(`${ROOT}/`);
  const targetMap = targets instanceof Map ? targets : new Map();
  const readNow = typeof now === "function" ? now : typeof clock === "function" ? clock : Date.now;
  const inFlight = new Set();
  const lastEnded = new Map();

  const signInUrls = () => Object.fromEntries(
    [...targetMap.entries()]
      .filter(([, target]) => typeof target?.origin === "string" && target.origin)
      .map(([environment, target]) => [environment, `${target.origin}/admin/login`]),
  );

  async function checkAccount(id) {
    const loaded = await readAccounts(accountsFile);
    if (loaded.error) return failure(loaded.error);
    const account = loaded.accounts.find((entry) => entry.id === id);
    if (!account) return { status: 404, body: { error: "Not found" } };
    if (!WEBSITE_ROLES.has(account.role)) return { status: 400, body: { error: "not a website account" } };
    if (inFlight.has(account.id)) return { status: 409, body: { error: "busy" } };

    const currentMs = readClockMs(readNow);
    const retryAfterS = remainingWaitSeconds(lastEnded.get(account.id), currentMs);
    if (retryAfterS > 0) return { status: 429, body: { error: "wait", retryAfterS } };

    const target = targetMap.get(account.environment);
    if (!target || typeof signIn !== "function") {
      lastEnded.set(account.id, currentMs);
      return { status: 200, body: { id: account.id, result: "unreachable", checkedAt: new Date(currentMs).toISOString() } };
    }

    inFlight.add(account.id);
    let outcome = null;
    let endedAt;
    try {
      outcome = await signIn({
        target,
        username: account.username,
        password: account.password,
        ...(wait ? { wait } : {}),
      });
    } catch {
      outcome = null;
    } finally {
      inFlight.delete(account.id);
      endedAt = readClockMs(readNow);
      lastEnded.set(account.id, endedAt);
    }

    const result = VALID_RESULTS.has(outcome?.result) ? outcome.result : "unreachable";
    return { status: 200, body: { id: account.id, result, checkedAt: new Date(endedAt).toISOString() } };
  }

  return {
    isQaPath,
    async handle(method, path) {
      if (!isQaPath(path)) return { status: 404, body: { error: "Not found" } };
      if (method === "GET" && path === ROOT) {
        const result = await readAccounts(accountsFile);
        if (result.error) return failure(result.error);
        return {
          status: 200,
          body: {
            accounts: result.accounts.map(({ id, environment, label, username, role }) => ({ id, environment, label, username, role })),
            signIn: signInUrls(),
          },
        };
      }
      const revealMatch = /^\/api\/qa-accounts\/([A-Za-z0-9_-]{1,64})\/reveal$/.exec(path);
      if (revealMatch && method === "POST") {
        const result = await readAccounts(accountsFile);
        if (result.error) return failure(result.error);
        const account = result.accounts.find(({ id }) => id === revealMatch[1]);
        return account ? { status: 200, body: { id: account.id, password: account.password } } : { status: 404, body: { error: "Not found" } };
      }
      if (revealMatch && method === "GET") return { status: 405, body: { error: "POST only" } };
      const checkMatch = /^\/api\/qa-accounts\/([A-Za-z0-9_-]{1,64})\/check$/.exec(path);
      if (checkMatch && method === "POST") return checkAccount(checkMatch[1]);
      if (checkMatch && method === "GET") return { status: 405, body: { error: "POST only" } };
      return { status: 404, body: { error: "Not found" } };
    },
  };
}
