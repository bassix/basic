// Tests for HTTP delivery (AK-51-03, AK-51-09, AK-51-10): host, origin, header and path checks.
// The server listens on 127.0.0.1 with an ephemeral port; requests go raw through node:http so Host/Origin can be chosen freely.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Collector } from "../collector.mjs";
import { createHandler } from "../http.mjs";
import { SnapshotStore } from "../store.mjs";

const T0 = Date.UTC(2026, 9, 24, 12, 0, 0);
const SECRET = "CANARY-SECRET-OUTSIDE-77";
let base;
let frontendDir;
let dataDir;
let server;
let port;
let time;
let collector;
let store;
let git;

function raw({ method = "GET", path = "/", headers = {}, host } = {}) {
  return new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, method, path, agent: false, headers: { host: host ?? `127.0.0.1:${port}`, connection: "close", ...headers } }, (res) => {
      const chunks = [];
      res.on("data", (chunk) => chunks.push(chunk));
      res.on("end", () => resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString("utf8") }));
    });
    req.on("error", reject);
    req.end();
  });
}

const json = (res) => JSON.parse(res.body);
const post = (extra = {}) => raw({ method: "POST", path: "/api/refresh", ...extra, headers: { origin: `http://127.0.0.1:${port}`, "x-mcr-request": "1", ...(extra.headers ?? {}) } });

function counters() {
  const health = collector.health();
  return { cycle: health.cycle, fetches: health.source_fetches, calls: git.calls };
}

function assertSecure(res, label) {
  assert.equal(res.headers["x-content-type-options"], "nosniff", label);
  assert.equal(res.headers["cache-control"], "no-store", label);
  assert.match(res.headers["content-security-policy"], /default-src 'self'/, label);
  assert.equal(res.headers["referrer-policy"], "no-referrer", label);
  for (const name of Object.keys(res.headers)) assert.equal(name.startsWith("access-control-"), false, `${label}: ${name}`);
}

before(async () => {
  base = mkdtempSync(join(tmpdir(), "mcr-http-"));
  frontendDir = join(base, "frontend");
  dataDir = join(base, "var");
  mkdirSync(join(frontendDir, "sub"), { recursive: true });
  mkdirSync(join(base, "server"));
  mkdirSync(join(base, "outside"));
  writeFileSync(join(frontendDir, "index.html"), "<!doctype html><title>MCR-Test</title>");
  writeFileSync(join(frontendDir, "style.css"), "body{color:red}");
  writeFileSync(join(frontendDir, "sub", "page.html"), "<p>sub</p>");
  writeFileSync(join(frontendDir, ".hidden"), SECRET);
  writeFileSync(join(frontendDir, "notes.md"), SECRET);
  writeFileSync(join(frontendDir, "script.mjs"), `export const s = "${SECRET}";`);
  writeFileSync(join(base, "secret.css"), `/* ${SECRET} */`);
  writeFileSync(join(base, "server", "config.mjs"), `export const s = "${SECRET}";`);
  writeFileSync(join(base, "outside", "x.css"), `/* ${SECRET} */`);
  symlinkSync(join(base, "secret.css"), join(frontendDir, "link.css"));
  symlinkSync(join(base, "outside"), join(frontendDir, "linkdir"));

  time = { t: T0 };
  git = { id: "git", calls: 0, async run() { git.calls += 1; return { data: { head: "a1", branch: "main", detached: false, changed_tracked: 0, untracked: 0 } }; } };
  store = new SnapshotStore(dataDir);
  store.load();
  collector = new Collector({ adapters: [git], store, intervalS: 30, clock: () => new Date(time.t) });
  await collector.runCycle("start");

  let handler = (_req, res) => res.end();
  server = createServer((req, res) => handler(req, res));
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  port = server.address().port;
  handler = createHandler({
    collector,
    frontendDir,
    port,
    startedAt: new Date(T0),
    clock: () => new Date(time.t),
    services: { handle: async () => ({ status: 200, body: { checked_at: 0, services: [] } }) },
  });
});

after(async () => {
  await collector?.whenIdle();
  server?.closeAllConnections?.();
  await new Promise((resolve) => (server ? server.close(resolve) : resolve()));
  rmSync(base, { recursive: true, force: true });
});

describe("Host check (DNS rebinding)", () => {
  const foreign = ["evil.example", "evil.example:80", "127.0.0.1", "localhost", "127.0.0.1:1", "[::1]:PORT", "0.0.0.0:PORT", "127.0.0.1.evil.example:PORT", "localhost.evil.example:PORT"];

  test("foreign or incomplete host yields 421 for API and static files, without a fetch", async () => {
    const before = counters();
    for (const template of foreign) {
      const host = template.replace("PORT", String(port));
      for (const path of ["/", "/style.css", "/api/health", "/api/snapshot", "/api/events", "/api/refresh", "/nope"]) {
        const res = await raw({ path, host });
        assert.equal(res.status, 421, `${host} ${path}`);
        assertSecure(res, `${host} ${path}`);
      }
      const posted = await post({ host, headers: { origin: `http://${host}` } });
      assert.equal(posted.status, 421, `POST ${host}`);
    }
    assert.deepEqual(counters(), before);
  });

  test("127.0.0.1:<port> and localhost:<port> are accepted", async () => {
    for (const host of [`127.0.0.1:${port}`, `localhost:${port}`]) {
      assert.equal((await raw({ path: "/api/health", host })).status, 200, host);
      assert.equal((await raw({ path: "/", host })).status, 200, host);
    }
  });

  test("421 carries no data", async () => {
    const res = await raw({ path: "/api/snapshot", host: "evil.example" });
    assert.equal(res.body.includes("revision"), false);
    assert.equal(res.body.includes(base), false);
  });
});

describe("Header lines on every response", () => {
  test("200, 304, 403, 404, 405 and 421 carry security headers and no CORS", async () => {
    const snap = await raw({ path: "/api/snapshot", headers: { origin: "http://evil.example" } });
    const cases = {
      "200 API": snap,
      "200 static": await raw({ path: "/" }),
      "200 health": await raw({ path: "/api/health" }),
      "304": await raw({ path: "/api/snapshot", headers: { "if-none-match": snap.headers.etag } }),
      "403": await raw({ method: "POST", path: "/api/refresh" }),
      "404 API": await raw({ path: "/api/unknown" }),
      "404 static": await raw({ path: "/does-not-exist.css" }),
      "405 refresh": await raw({ path: "/api/refresh" }),
      "405 snapshot": await raw({ method: "POST", path: "/api/snapshot" }),
      "405 static": await raw({ method: "POST", path: "/" }),
      "421": await raw({ host: "evil.example" }),
    };
    const expected = { "200 API": 200, "200 static": 200, "200 health": 200, 304: 304, 403: 403, "404 API": 404, "404 static": 404, "405 refresh": 405, "405 snapshot": 405, "405 static": 405, 421: 421 };
    for (const [label, res] of Object.entries(cases)) {
      assert.equal(res.status, expected[label], label);
      assertSecure(res, label);
    }
  });

  test("even a preflight (OPTIONS) gets no CORS grant", async () => {
    const res = await raw({ method: "OPTIONS", path: "/api/refresh", headers: { origin: "http://evil.example", "access-control-request-method": "POST" } });
    assert.ok([403, 405].includes(res.status), String(res.status));
    assertSecure(res, "OPTIONS");
  });
});

describe("POST /api/refresh", () => {
  test("without Origin, with null, foreign Origin, wrong scheme or port, different host name: 403 and no cycle", async () => {
    const before = counters();
    const origins = [undefined, "null", "", "http://evil.example", `http://127.0.0.1.evil.example:${port}`, `https://127.0.0.1:${port}`, `http://127.0.0.1:${port + 1}`, "http://127.0.0.1", `http://localhost:${port}`, `http://127.0.0.1:${port}/`, `http://127.0.0.1:${port}/x`];
    for (const origin of origins) {
      const headers = { "x-mcr-request": "1" };
      if (origin !== undefined) headers.origin = origin;
      const res = await raw({ method: "POST", path: "/api/refresh", headers });
      assert.equal(res.status, 403, `Origin ${JSON.stringify(origin)}`);
      assertSecure(res, "403");
    }
    assert.deepEqual(counters(), before);
  });

  test("without or with wrong X-MCR-Request: 403 and no cycle", async () => {
    const before = counters();
    for (const value of [undefined, "0", "true", "", "11"]) {
      const headers = { origin: `http://127.0.0.1:${port}` };
      if (value !== undefined) headers["x-mcr-request"] = value;
      const res = await raw({ method: "POST", path: "/api/refresh", headers });
      assert.equal(res.status, 403, `Header ${JSON.stringify(value)}`);
    }
    assert.deepEqual(counters(), before);
  });

  test("exact Origin and header: 202, the cycle runs; a second call within 5 s is not accepted", async () => {
    // The minimum gap also applies to the start cycle from before() (review #14, round 6): accepted only 5 s afterwards.
    const early = await post();
    assert.equal(json(early).accepted, false);
    time.t += 5000;
    const before = counters();
    const res = await post();
    assert.equal(res.status, 202);
    assert.equal(json(res).accepted, true);
    await collector.whenIdle();
    const after = counters();
    assert.equal(after.cycle, before.cycle + 1);
    assert.equal(after.calls, before.calls + 1);

    time.t += 1000;
    const again = await post();
    assert.equal(again.status, 202);
    assert.equal(json(again).accepted, false);
    assert.equal(json(again).retry_after_ms, 4000);
    await collector.whenIdle();
    assert.equal(counters().cycle, after.cycle, "rejected refresh starts nothing");
  });

  test("also accepted via localhost:<port> with a matching Origin", async () => {
    time.t += 10_000;
    const host = `localhost:${port}`;
    const res = await post({ host, headers: { origin: `http://${host}` } });
    assert.equal(res.status, 202);
    assert.equal(json(res).accepted, true);
    await collector.whenIdle();
  });

  test("GET /api/refresh is 405 with Allow: POST and starts nothing", async () => {
    const before = counters();
    const res = await raw({ path: "/api/refresh", headers: { origin: `http://127.0.0.1:${port}`, "x-mcr-request": "1" } });
    assert.equal(res.status, 405);
    assert.equal(res.headers.allow, "POST");
    assert.deepEqual(counters(), before);
  });
});

describe("GET /api/snapshot and /api/health", () => {
  test("returns revision, freshness with cycle and sources, and the snapshot", async () => {
    const res = await raw({ path: "/api/snapshot" });
    assert.equal(res.status, 200);
    assert.match(res.headers["content-type"], /^application\/json/);
    const body = json(res);
    assert.equal(body.revision, store.current.revision);
    assert.equal(body.snapshot.revision, body.revision);
    assert.equal(body.freshness.cycle, collector.health().cycle);
    assert.equal(body.freshness.sources.length, 1);
    assert.equal(body.freshness.sources[0].id, "git");
    assert.equal(body.freshness.sources[0].status, "fresh");
    assert.equal(body.snapshot.local.head, "a1");
    assert.equal(res.body.includes(base), false, "no absolute host paths");
  });

  test("ETag from revision and cycle; If-None-Match yields 304 without content, a new cycle changes the ETag", async () => {
    const first = await raw({ path: "/api/snapshot" });
    const etag = first.headers.etag;
    assert.equal(etag, `"r${store.current.revision}-c${collector.health().cycle}"`);
    const cached = await raw({ path: "/api/snapshot", headers: { "if-none-match": etag } });
    assert.equal(cached.status, 304);
    assert.equal(cached.body, "");
    assert.equal(cached.headers.etag, etag);
    time.t += 30_000;
    await collector.runCycle("timer");
    const next = await raw({ path: "/api/snapshot", headers: { "if-none-match": etag } });
    assert.equal(next.status, 200);
    assert.notEqual(next.headers.etag, etag);
    assert.equal(json(next).freshness.cycle, collector.health().cycle);
  });

  test("client requests do not increase source_fetches (AK-51-03)", async () => {
    const before = counters();
    await Promise.all(Array.from({ length: 40 }, (_, i) => raw({ path: i % 2 ? "/api/snapshot" : "/api/health" })));
    assert.deepEqual(counters(), before);
  });

  test("/api/health returns health and counters, separate from data freshness", async () => {
    const body = json(await raw({ path: "/api/health" }));
    assert.equal(body.ok, true);
    assert.equal(typeof body.source_fetches, "number");
    assert.equal(typeof body.cycle, "number");
    assert.equal(body.started_at, new Date(T0).toISOString());
    assert.equal(Object.hasOwn(body, "sources"), false);
  });

  test("GET /api/services answers with the body of the services route", async () => {
    const res = await raw({ path: "/api/services" });
    assert.equal(res.status, 200);
    assert.deepEqual(json(res), { checked_at: 0, services: [] });
  });

  test("without a published snapshot: revision null and ETag r0-c0", async () => {
    const emptyDir = mkdtempSync(join(tmpdir(), "mcr-http-empty-"));
    const emptyStore = new SnapshotStore(emptyDir);
    emptyStore.load();
    const empty = new Collector({ adapters: [git], store: emptyStore, intervalS: 30, clock: () => new Date(time.t) });
    const handler = createHandler({ collector: empty, frontendDir, port: 1 });
    const results = [];
    const response = { writeHead: (status, headers) => results.push({ status, headers }), end: (body) => results.push({ body }) };
    await handler({ method: "GET", url: "/api/snapshot", headers: { host: "127.0.0.1:1" } }, response);
    rmSync(emptyDir, { recursive: true, force: true });
    assert.equal(results[0].status, 200);
    assert.equal(results[0].headers.ETag, '"r0-c0"');
    assert.equal(JSON.parse(results[1].body).revision, null);
  });
});

describe("GET /api/events", () => {
  before(() => {
    store.addEvents([]); // consume the baseline
    store.addEvents(Array.from({ length: 250 }, (_, i) => ({ id: `ev-${String(i + 1).padStart(3, "0")}`, kind: "log", at: "2026-10-24T12:00:00+02:00", title: `E${i + 1}` })));
  });

  test("limit is capped at 200, default 50", async () => {
    assert.equal(json(await raw({ path: "/api/events?limit=1000" })).events.length, 200);
    assert.equal(json(await raw({ path: "/api/events?limit=200" })).events.length, 200);
    assert.equal(json(await raw({ path: "/api/events?limit=7" })).events.length, 7);
    assert.equal(json(await raw({ path: "/api/events" })).events.length, 50);
    assert.equal(json(await raw({ path: "/api/events?limit=abc" })).events.length, 50);
    assert.equal(json(await raw({ path: "/api/events?limit=-5" })).events.length, 1);
  });

  test("after continues behind the given ID", async () => {
    const res = json(await raw({ path: "/api/events?after=ev-248&limit=10" }));
    assert.deepEqual(res.events.map((e) => e.id), ["ev-249", "ev-250"]);
  });

  test("invalid after yields 400", async () => {
    for (const after of ["a%20b", "%3Cscript%3E", "x".repeat(201), "..%2Fetc", "a%0Ab", "%22", "a%2Fb"]) {
      const res = await raw({ path: `/api/events?after=${after}` });
      assert.equal(res.status, 400, after);
      assertSecure(res, "400");
    }
  });

  test("POST on /api/events is 405", async () => {
    assert.equal((await raw({ method: "POST", path: "/api/events" })).status, 405);
  });
});

describe("static files", () => {
  test("/ serves index.html as text/html, style.css as text/css", async () => {
    const index = await raw({ path: "/" });
    assert.equal(index.status, 200);
    assert.match(index.headers["content-type"], /^text\/html/);
    assert.match(index.body, /MCR-Test/);
    const css = await raw({ path: "/style.css" });
    assert.equal(css.status, 200);
    assert.match(css.headers["content-type"], /^text\/css/);
    assert.equal((await raw({ path: "/sub/page.html" })).status, 200);
  });

  test("traversal attempts yield 404 or 400 and never content from outside", async () => {
    const paths = [
      "/../server/config.mjs",
      "/%2e%2e/server/config.mjs",
      "/%2e%2e%2fserver%2fconfig.mjs",
      "/../secret.css",
      "/%2e%2e/secret.css",
      "/%2e%2e%2fsecret.css",
      "/..%2fsecret.css",
      "/sub/../../secret.css",
      "/sub/%2e%2e/%2e%2e/secret.css",
      "/sub/..%2f..%2fsecret.css",
      "/%2e%2e%5csecret.css",
      "/..%5csecret.css",
      "/%252e%252e/secret.css",
      "/./../secret.css",
    ];
    for (const path of paths) {
      const res = await raw({ path });
      assert.ok([400, 404].includes(res.status), `${path} → ${res.status}`);
      assert.equal(res.body.includes(SECRET), false, path);
      assertSecure(res, path);
    }
  });

  test("a path with a double slash at the start never serves content from outside the frontend", async () => {
    // new URL("//secret.css", base) interprets the path as a host; the home page is then served, never the file.
    const res = await raw({ path: "//secret.css" });
    assert.equal(res.body.includes(SECRET), false);
    assert.ok([200, 400, 404].includes(res.status));
  });

  test("hidden files and encoded NUL characters are rejected", async () => {
    for (const path of ["/.hidden", "/%2ehidden", "/.git/config", "/sub/.hidden.css", "/%00", "/index.html%00.png", "/style.css%00", "/%00.css"]) {
      const res = await raw({ path });
      assert.ok([400, 404].includes(res.status), `${path} → ${res.status}`);
      assert.equal(res.body.includes(SECRET), false, path);
    }
  });

  test("invalid percent-encoding yields 400 or 404", async () => {
    const res = await raw({ path: "/%E0%A4%A" });
    assert.ok([400, 404].includes(res.status));
  });

  test("unknown extensions (.md, .mjs, no extension) are not served", async () => {
    for (const path of ["/notes.md", "/script.mjs", "/index", "/sub/", "/sub"]) {
      const res = await raw({ path });
      assert.equal(res.status, 404, path);
      assert.equal(res.body.includes(SECRET), false, path);
    }
  });

  test("a symlink in the frontend directory that points outside is not served", async () => {
    for (const path of ["/link.css", "/linkdir/x.css"]) {
      const res = await raw({ path });
      assert.equal(res.status, 404, path);
      assert.equal(res.body.includes(SECRET), false, path);
    }
  });

  test("only GET and HEAD are allowed", async () => {
    const res = await raw({ method: "POST", path: "/style.css" });
    assert.equal(res.status, 405);
    assert.equal(res.headers.allow, "GET");
  });
});
