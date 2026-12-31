// HTTP delivery (plan/50-control-room/50-control-room.md, API; R-51-01, R-51-14; 54-workbench.md, R-54-01): frontend,
// read API and the task API of the workbench on loopback or, with MCR_BIND, on the LAN. Host check against DNS rebinding, exact Origin and a dedicated header for POST, security headers on every response,
// no CORS grant. The browser never passes paths, URLs or commands to sources.
import { createServer } from "node:http";
import { lstat, readFile, realpath } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { createLogRoutes } from "./routes/log.mjs";
import { MAX_BODY_BYTES } from "./routes/tasks.mjs";
import { hostHeader, isLoopback } from "./network.mjs";
import { entrySummary } from "./entry-summary.mjs";
import { pullDetail } from "./list-detail.mjs";
export { isLoopback } from "./network.mjs";

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

const SECURITY_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer",
  "X-Frame-Options": "DENY",
  "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'; frame-ancestors 'none'",
};

const MAX_EVENTS = 200;
const REFRESH_WAIT_MS = 20000;

function send(response, status, body, headers = {}) {
  const payload = typeof body === "string" || Buffer.isBuffer(body) ? body : JSON.stringify(body);
  const type = typeof body === "string" || Buffer.isBuffer(body) ? "text/plain; charset=utf-8" : "application/json; charset=utf-8";
  response.writeHead(status, { ...SECURITY_HEADERS, "Content-Type": type, ...headers });
  response.end(payload);
}

// DNS rebinding: exact configured hosts and port, never wildcard or automatically discovered interface addresses.
export function hostPolicy({ port, bind = "127.0.0.1", names = [] }) {
  const fixed = new Set([`127.0.0.1:${port}`, `localhost:${port}`]);
  if (isLoopback(bind)) {
    fixed.add(hostHeader(bind, port));
    return (host) => fixed.has(host);
  }
  for (const name of names) fixed.add(hostHeader(name, port));
  return (host) => typeof host === "string" && fixed.has(host.toLowerCase());
}

// sameOrigin: a write request needs exactly its own Origin and the dedicated header (CSRF, DNS rebinding).
const sameOrigin = (request, host) => request.headers.origin === `http://${host}` && request.headers["x-mcr-request"] === "1";

// readJson reads a JSON body of at most `limit` bytes; a wrong type, an oversized or an invalid body rejects with a status.
function readJson(request, limit) {
  const failed = (status, message) => Object.assign(new Error(message), { status });
  if (!/^application\/json(;|$)/.test(request.headers["content-type"] ?? "")) return Promise.reject(failed(415, "Content-Type application/json expected"));
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    request.on("data", (chunk) => {
      size += chunk.length;
      if (size <= limit) return chunks.push(chunk);
      // The rest is discarded unread; the response closes the connection.
      reject(failed(413, "Body too large"));
      request.removeAllListeners("data");
      request.resume();
    });
    request.on("end", () => {
      try {
        resolve(JSON.parse(Buffer.concat(chunks).toString("utf8")));
      } catch {
        reject(failed(400, "Invalid JSON"));
      }
    });
    request.on("error", () => reject(failed(400, "Body not readable")));
  });
}

async function serveStatic(frontendDir, pathname, response, dataDir) {
  let decoded;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return send(response, 400, "Invalid path\n");
  }
  if (decoded.includes("\0") || decoded.split("/").some((part) => part.startsWith("."))) return send(response, 404, "Not found\n");
  const relative = normalize(decoded === "/" ? "/index.html" : decoded).replace(/^[/\\]+/, "");
  const type = CONTENT_TYPES[extname(relative)];
  if (!type) return send(response, 404, "Not found\n");
  try {
    const root = await realpath(frontendDir);
    const file = await realpath(join(root, relative));
    if (!file.startsWith(root + sep) || !(await lstat(file)).isFile()) return send(response, 404, "Not found\n");
    // Exclude private state even if an operator accidentally places MCR_DATA_DIR inside the frontend.
    const dataRoot = dataDir ? await realpath(dataDir) : null;
    if (dataRoot && (file === dataRoot || file.startsWith(dataRoot + sep))) return send(response, 404, "Not found\n");
    const body = await readFile(file);
    response.writeHead(200, { ...SECURITY_HEADERS, "Content-Type": type });
    return response.end(body);
  } catch {
    return send(response, 404, "Not found\n");
  }
}

export function createHandler({ collector, frontendDir, port, bind = "127.0.0.1", hostNames = [], interfaces, readLog = null, readRetro = null, sanitizeRetro = null, redact, tasks = null, services = null, qaAccounts = null, startedAt = new Date(), clock = () => new Date() }) {
  if (readRetro && (typeof redact !== "function" || typeof sanitizeRetro !== "function")) throw new TypeError("A retrospective reader needs redaction and credential masking");
  const allowed = hostPolicy({ port, bind, names: hostNames, interfaces });
  const logRoutes = createLogRoutes({ events: () => collector.logEvents?.() ?? null, historyPage: (params) => collector.logHistoryPage?.(params) ?? { available: false, scope: "history", events: [], page: 1, pages: 0, size: 20 }, readMessage: readLog, redact });
  return async function handle(request, response) {
    const host = (request.headers.host ?? "").toLowerCase();
    if (!allowed(host)) return send(response, 421, "Unknown host\n");
    let url;
    try {
      url = new URL(request.url ?? "/", `http://${host}`);
    } catch {
      return send(response, 400, "Invalid request target\n");
    }
    const path = url.pathname;

    if (path.startsWith("/api/")) {
      if (qaAccounts?.isQaPath(path)) {
        const privateHeaders = { "Cache-Control": "no-store, private" };
        // #680: QA access shares the explicit Host policy above, including trusted LAN hosts.
        if (request.method !== "GET" && !sameOrigin(request, host)) return send(response, 403, { error: "Origin or X-MCR-Request header missing" }, privateHeaders);
        if (request.headers["transfer-encoding"] || Number(request.headers["content-length"] ?? 0) !== 0) return send(response, 413, { error: "Request body not accepted" }, { ...privateHeaders, Connection: "close" });
        const result = await qaAccounts.handle(request.method, path);
        return send(response, result.status, result.body, privateHeaders);
      }
      if (tasks?.isTaskPath(path)) {
        if (tasks.enabled === false) return send(response, 404, { error: "Unknown endpoint" });
        if (request.method !== "GET" && !sameOrigin(request, host)) return send(response, 403, { error: "Origin or X-MCR-Request header missing" });
        const result = await tasks.handle(request.method, path, () => readJson(request, MAX_BODY_BYTES), url.searchParams);
        return send(response, result.status, result.body, result.status === 413 ? { Connection: "close" } : {});
      }
      if (path === "/api/refresh") {
        if (request.method !== "POST") return send(response, 405, { error: "POST only" }, { Allow: "POST" });
        if (!sameOrigin(request, host)) return send(response, 403, { error: "Origin or X-MCR-Request header missing" });
        // The response waits for the cycle (REFRESH_WAIT_MS at most) so the following request sees the new state.
        const { done, ...result } = collector.refresh();
        if (done) await Promise.race([done.catch(() => {}), new Promise((resolve) => setTimeout(resolve, REFRESH_WAIT_MS))]);
        return send(response, 202, { ...result, revision: collector.store.current?.revision ?? null });
      }
      if (request.method !== "GET") return send(response, 405, { error: "GET only" }, { Allow: "GET" });
      if (path === "/api/services" && services) {
        const result = await services.handle();
        return send(response, result.status, result.body);
      }
      if (path === "/api/health") {
        return send(response, 200, { ok: true, started_at: startedAt.toISOString(), uptime_s: Math.round((clock() - startedAt) / 1000), ...collector.health() });
      }
      if (path === "/api/snapshot") {
        const { snapshot, freshness } = collector.view();
        const etag = `"r${snapshot?.revision ?? 0}-c${freshness.cycle}"`;
        if (request.headers["if-none-match"] === etag) {
          response.writeHead(304, { ...SECURITY_HEADERS, ETag: etag });
          return response.end();
        }
        return send(response, 200, { revision: snapshot?.revision ?? null, freshness, snapshot }, { ETag: etag });
      }
      if (path === "/api/summary") {
        if (url.search) return send(response, 400, { error: "Invalid query parameters" });
        return send(response, 200, entrySummary(collector.view()));
      }
      const detail = /^\/api\/details\/pulls\/([1-9][0-9]{0,9})$/.exec(path);
      if (detail) {
        if (url.search) return send(response, 400, { error: "Invalid query parameters" });
        const body = pullDetail(collector.store.current, Number(detail[1]));
        return body ? send(response, 200, body) : send(response, 404, { error: "Pull request not in the current collected snapshot" });
      }
      const retro = /^\/api\/details\/retros\/([1-9][0-9]{0,9})$/.exec(path);
      if (retro) {
        if (url.search) return send(response, 400, { error: "Invalid query parameters" });
        const number = Number(retro[1]);
        const listed = collector.store.current?.objects?.retro?.retros?.some(item => item.issue === number);
        if (!readRetro || !listed) return send(response, 404, { error: "Retrospective not in the collected inventory" });
        try {
          const result = await readRetro(number);
          if (!result) return send(response, 404, { error: "Retrospective no longer present" });
          const { text, withheld } = redact(sanitizeRetro(result.markdown));
          return send(response, 200, { number, markdown: text, withheld, truncated: result.truncated });
        } catch { return send(response, 422, { error: "Retrospective not readable" }); }
      }
      const list = /^\/api\/lists\/(issues|pulls|signals|sprints|releases|milestones|runs|usage|retros|lessons|decisions|effort)$/.exec(path);
      if (list && collector.readModel) {
        try { return send(response, 200, collector.readModel.query(list[1], url.searchParams)); }
        catch (error) {
          if (error?.code === "QUERY_PARAMETER") return send(response, 400, { error: "Invalid query parameters" });
          throw error;
        }
      }
      if (path === "/api/events") {
        const after = url.searchParams.get("after");
        const limit = Math.min(Math.max(Number.parseInt(url.searchParams.get("limit") ?? "50", 10) || 50, 1), MAX_EVENTS);
        if (after !== null && !/^[\w:.>+-]{1,200}$/.test(after)) return send(response, 400, { error: "after invalid" });
        return send(response, 200, { events: collector.store.eventsAfter(after, limit) });
      }
      const log = await logRoutes.handle(path, url.searchParams);
      if (log) return send(response, log.status, log.body);
      return send(response, 404, { error: "Unknown endpoint" });
    }

    if (request.method !== "GET" && request.method !== "HEAD") return send(response, 405, "GET only\n", { Allow: "GET" });
    return serveStatic(frontendDir, path, response, collector.store?.dataDir);
  };
}

// guarded catches every error of a request: fixed 500 response, the service keeps running.
export function guarded(handler) {
  return (request, response) =>
    Promise.resolve(handler(request, response)).catch(() => {
      if (!response.headersSent) send(response, 500, "Internal error\n");
      else response.destroy();
    });
}

export function startServer(options) {
  const server = createServer(guarded(createHandler(options)));
  return new Promise((resolvePromise, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.bind ?? "127.0.0.1", () => resolvePromise(server));
  });
}
