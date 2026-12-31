// One-shot sign-in verification against a configured non-production environment.
// Secrets, tokens, cookies and response bodies are never logged, stored or put into errors.
import { request as httpRequest } from "node:http";
import { request as httpsRequest } from "node:https";
import { isIP } from "node:net";

export const REQUEST_TIMEOUT_MS = 8000;
export const TOKEN_WAIT_MS = 3000;
const MAX_RESPONSE_BYTES = 65536;
const EPOCH_FLOOR_MS = Date.UTC(2000, 0, 1);

function normalizeOrigin(raw) {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const url = new URL(raw);
    if ((url.protocol !== "http:" && url.protocol !== "https:") || url.username || url.password || url.search || url.hash || url.pathname !== "/") {
      return null;
    }
    return url.origin;
  } catch {
    return null;
  }
}

function nowMs(now) {
  const value = now();
  return value instanceof Date ? value.getTime() : Number(value);
}

const toIso = (now) => new Date(nowMs(now)).toISOString();
const defaultWait = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

function serverNameFromHost(hostHeader) {
  if (typeof hostHeader !== "string" || !hostHeader) return undefined;
  try {
    const host = new URL(`https://${hostHeader}`).hostname;
    return isIP(host) ? undefined : host;
  } catch {
    return undefined;
  }
}

// Own certificates of the configured test environments are accepted like in services.mjs, never for another host.
export function tlsOptionsFor(url, { allowedOrigins = [], hostHeader = null } = {}) {
  const parsed = url instanceof URL ? url : new URL(url);
  if (parsed.protocol !== "https:") return {};
  const allowed = allowedOrigins instanceof Set
    ? allowedOrigins
    : new Set([...allowedOrigins].map(normalizeOrigin).filter(Boolean));
  const options = { rejectUnauthorized: !allowed.has(parsed.origin) };
  const servername = serverNameFromHost(hostHeader);
  if (servername) options.servername = servername;
  return options;
}

function getSetCookies(headers) {
  if (!headers) return [];
  if (typeof headers.getSetCookie === "function") return headers.getSetCookie();
  if (typeof headers.get === "function") {
    const value = headers.get("set-cookie");
    return value ? [value] : [];
  }
  const values = [];
  for (const [key, value] of Object.entries(headers)) {
    if (key.toLowerCase() !== "set-cookie") continue;
    if (Array.isArray(value)) values.push(...value);
    else if (typeof value === "string") values.push(value);
  }
  return values;
}

function isClearedCookie(value, attributes) {
  if (!value) return true;
  for (const rawAttr of attributes) {
    const [rawKey, ...rest] = rawAttr.split("=");
    const key = rawKey.trim().toLowerCase();
    const attrValue = rest.join("=").trim();
    if (key === "max-age") {
      const seconds = Number(attrValue);
      if (Number.isFinite(seconds) && seconds <= 0) return true;
    }
    if (key === "expires") {
      const when = Date.parse(attrValue);
      if (Number.isFinite(when) && when < EPOCH_FLOOR_MS) return true;
    }
  }
  return false;
}

export function extractSessionCookie(headers) {
  const cookies = new Map();
  for (const raw of getSetCookies(headers)) {
    if (typeof raw !== "string") continue;
    const [pair, ...attributes] = raw.split(";");
    const eq = pair.indexOf("=");
    if (eq <= 0) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    if (!name || /[\r\n]/.test(name) || /[\r\n]/.test(value)) continue;
    if (isClearedCookie(value, attributes)) {
      cookies.delete(name);
      continue;
    }
    cookies.set(name, value);
  }
  if (cookies.size === 0) return null;
  return [...cookies.entries()].map(([name, value]) => `${name}=${value}`).join("; ");
}

function parseToken(body) {
  let data = body;
  if (typeof body === "string") {
    if (!body) return null;
    try { data = JSON.parse(body); } catch { return null; }
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return null;
  const { ts0, ts, nonce, sig } = data;
  const validTime = (value) => Number.isInteger(value) && value > 0;
  if (!validTime(ts0) || !validTime(ts) || typeof nonce !== "string" || !nonce || typeof sig !== "string" || !sig) {
    return null;
  }
  return { ts0, ts, nonce, sig };
}

function mapLoginStatus(status) {
  if (status === 200 || status === 204) return "works";
  if (status === 401) return "refused";
  if (status === 429) return "locked";
  return "unreachable";
}

export function createSignInRequest({ allowedOrigins = [], timeoutMs = REQUEST_TIMEOUT_MS } = {}) {
  const allowed = new Set([...allowedOrigins].map(normalizeOrigin).filter(Boolean));
  return function sendRequest({ url, method = "GET", headers = {}, body = null, hostHeader = null, timeoutMs: callTimeout = timeoutMs, signal } = {}) {
    return new Promise((resolve, reject) => {
      let parsed;
      try { parsed = new URL(url); } catch { reject(new Error("request_failed")); return; }
      if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
        reject(new Error("request_failed"));
        return;
      }
      const Client = parsed.protocol === "https:" ? httpsRequest : httpRequest;
      const payload = typeof body === "string" ? Buffer.from(body, "utf8") : null;
      const options = {
        method,
        timeout: callTimeout,
        agent: false,
        signal,
        headers: {
          ...headers,
          ...(hostHeader ? { Host: hostHeader } : {}),
          ...(payload !== null ? { "Content-Length": String(payload.length) } : {}),
        },
        ...tlsOptionsFor(parsed, { allowedOrigins: allowed, hostHeader }),
      };

      let settled = false;
      let gotResponse = false;
      const settle = (fn, value) => {
        if (settled) return;
        settled = true;
        clearTimeout(hard);
        fn(value);
      };

      // Node's http/https request never follows redirects.
      const req = Client(parsed, options, (res) => {
        gotResponse = true;
        const chunks = [];
        let total = 0;
        let overflow = false;
        res.on("data", (chunk) => {
          total += chunk.length;
          if (total > MAX_RESPONSE_BYTES) {
            overflow = true;
            res.destroy();
            return;
          }
          chunks.push(chunk);
        });
        res.on("end", () => {
          if (overflow) return settle(reject, new Error("response_too_large"));
          settle(resolve, {
            status: res.statusCode ?? 0,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          });
        });
        res.on("aborted", () => settle(reject, new Error("request_failed")));
        res.on("error", () => settle(reject, new Error("request_failed")));
        res.on("close", () => { if (!res.complete) settle(reject, new Error("request_failed")); });
      });

      const hard = setTimeout(() => {
        req.destroy();
        settle(reject, new Error("timeout"));
      }, callTimeout);

      req.on("timeout", () => {
        req.destroy();
        settle(reject, new Error("timeout"));
      });
      req.on("error", () => settle(reject, new Error("request_failed")));
      req.on("close", () => { if (!gotResponse) settle(reject, new Error("request_failed")); });

      if (payload !== null) req.write(payload);
      req.end();
    });
  };
}

async function runBounded(send, spec, timeoutMs) {
  const controller = new AbortController();
  let timer;
  const attempt = Promise.resolve().then(() => send({ ...spec, timeoutMs, signal: controller.signal }));
  // Prevent an unhandled rejection if the deadline fires before the underlying request rejects.
  attempt.catch(() => {});
  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => {
        controller.abort();
        reject(new Error("timeout"));
      }, timeoutMs);
    });
    return await Promise.race([attempt, deadline]);
  } finally {
    clearTimeout(timer);
  }
}

export async function signInOnce({
  origin,
  connectOrigin = origin,
  hostHeader = null,
  username,
  password,
  request = null,
  allowedOrigins = [],
  now = Date.now,
  wait = defaultWait,
  timeoutMs = REQUEST_TIMEOUT_MS,
  waitMs = TOKEN_WAIT_MS,
} = {}) {
  const safeOrigin = normalizeOrigin(origin);
  const safeTarget = normalizeOrigin(connectOrigin);
  if (!safeOrigin || !safeTarget || typeof username !== "string" || !username || typeof password !== "string" || !password) {
    return { result: "unreachable", checkedAt: toIso(now) };
  }
  const send = typeof request === "function" ? request : createSignInRequest({ allowedOrigins, timeoutMs });

  let token;
  try {
    const tokenResponse = await runBounded(send, {
      method: "GET",
      url: `${safeTarget}/api/forms/token?form=login`,
      headers: { Accept: "application/json" },
      body: null,
      hostHeader,
    }, timeoutMs);
    if (tokenResponse?.status !== 200) return { result: "unreachable", checkedAt: toIso(now) };
    token = parseToken(tokenResponse.body);
    if (!token) return { result: "unreachable", checkedAt: toIso(now) };
  } catch {
    return { result: "unreachable", checkedAt: toIso(now) };
  }

  try {
    await wait(waitMs);
  } catch {
    return { result: "unreachable", checkedAt: toIso(now) };
  }

  let loginResponse;
  try {
    loginResponse = await runBounded(send, {
      method: "POST",
      url: `${safeTarget}/api/login`,
      headers: {
        Origin: safeOrigin,
        Accept: "application/json",
        "Content-Type": "application/json",
      },
      body: JSON.stringify({
        email: username,
        password,
        hp: "",
        ts0: token.ts0,
        ts: token.ts,
        nonce: token.nonce,
        sig: token.sig,
      }),
      hostHeader,
    }, timeoutMs);
  } catch {
    return { result: "unreachable", checkedAt: toIso(now) };
  }

  const result = mapLoginStatus(loginResponse?.status);
  if (result === "works") {
    const cookie = extractSessionCookie(loginResponse?.headers);
    try {
      await runBounded(send, {
        method: "POST",
        url: `${safeTarget}/api/logout`,
        headers: {
          Origin: safeOrigin,
          Accept: "application/json",
          "Content-Type": "application/json",
          ...(cookie ? { Cookie: cookie } : {}),
        },
        body: "{}",
        hostHeader,
      }, timeoutMs);
    } catch {
      // A failed sign-out does not change the result.
    }
  }

  return { result, checkedAt: toIso(now) };
}
