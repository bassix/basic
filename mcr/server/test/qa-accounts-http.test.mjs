import { afterEach, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createHandler } from "../http.mjs";
import { loadConfig } from "../config.mjs";
import { createQaAccountsRoute } from "../qa-accounts.mjs";
import { createSignIn, resolveTargets } from "../qa-sign-in-targets.mjs";

const secret = "CANARY-QA-only-password-53";
let directory;
let server;
afterEach(async () => {
  if (server) { server.closeAllConnections(); await new Promise((resolve) => server.close(resolve)); server = null; }
  if (directory) { rmSync(directory, { recursive: true, force: true }); directory = null; }
});
async function fixture({ bind = "127.0.0.1", runtimeEnv } = {}) {
  directory = mkdtempSync(join(tmpdir(), "qa-private-http-"));
  const file = join(directory, ".accounts.json");
  writeFileSync(file, JSON.stringify({ version: 1, accounts: [{ id: "qa1", environment: "stage", label: "Test", username: "qa@example.invalid", role: "admin", password: secret }] }), { mode: 0o600 });
  chmodSync(file, 0o600);
  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const config = runtimeEnv ? loadConfig({ env: { ...runtimeEnv, MCR_PROJECT_ROOT: directory } }) : null;
  server.on("request", createHandler({
    port,
    bind: config?.bind ?? bind,
    hostNames: config?.hostNames ?? ["trusted.example", "mcr"],
    frontendDir: directory,
    collector: { health: () => ({ ok: true }), view: () => ({ snapshot: { safe: true }, freshness: {} }) },
    services: { handle: async () => ({ status: 200, body: { environments: [] } }) },
    qaAccounts: createQaAccountsRoute(config?.qaAccounts ?? { accountsFile: file }),
  }));
  return `http://127.0.0.1:${port}`;
}

test("ordinary HTTP responses never contain a password and all private responses are uncached", async () => {
  const base = await fixture();
  for (const path of ["/api/health", "/api/snapshot", "/api/services", "/api/qa-accounts", "/.accounts.json"]) {
    const response = await fetch(base + path);
    const body = await response.text();
    assert.equal(body.includes(secret), false, path);
    if (path === "/api/qa-accounts") { assert.equal(response.status, 200); assert.equal(response.headers.get("cache-control"), "no-store, private"); }
    if (path === "/.accounts.json") assert.equal(response.status, 404);
  }
});

test("only the guarded explicit POST reveals, and a request body is never accepted", async () => {
  const base = await fixture();
  const url = base + "/api/qa-accounts/qa1/reveal";
  assert.equal((await fetch(url)).status, 405);
  for (const headers of [{}, { Origin: base }, { Origin: "http://foreign.example", "X-MCR-Request": "1" }, { Origin: base + "0", "X-MCR-Request": "1" }]) {
    const response = await fetch(url, { method: "POST", headers });
    assert.equal(response.status, 403);
    assert.equal((await response.text()).includes(secret), false);
  }
  const headers = { Origin: base, "X-MCR-Request": "1" };
  const withBody = await fetch(url, { method: "POST", headers, body: "{}" });
  assert.equal(withBody.status, 413);
  const response = await fetch(url, { method: "POST", headers });
  assert.equal(response.status, 200);
  assert.equal(response.headers.get("cache-control"), "no-store, private");
  assert.deepEqual(await response.json(), { id: "qa1", password: secret });
});

// #680 replaces #546(A) condition 1 and #644's global LAN shutdown. The
// same Host/Origin boundary now covers metadata and explicit password reveal.
test("QA works through every configured native/Docker LAN edge and after loopback recovery (#680)", async () => {
  const native = { MCR_BIND: "127.0.0.1", MCR_PUBLISH_BIND: "127.0.0.1", MCR_HOSTS: "trusted.example,192.0.2.20,mcr", CADDY_BIND: "127.0.0.1", NGINX_BIND: "127.0.0.1", MCR_QA_PROXY_BIND: "127.0.0.1", MCR_QA_NGINX_BIND: "127.0.0.1" };
  const docker = { ...native, MCR_BIND: "0.0.0.0", MCR_QA_LOCAL_DOCKER: "1" };
  const exposures = ["MCR_PUBLISH_BIND", "CADDY_BIND", "NGINX_BIND", "MCR_QA_PROXY_BIND", "MCR_QA_NGINX_BIND"];
  const cases = [native, docker, { ...native, MCR_BIND: "0.0.0.0" }, ...[native, docker].flatMap((env) => exposures.map((key) => ({ ...env, [key]: "0.0.0.0" })))];
  for (const runtimeEnv of cases) {
    const base = await fixture({ runtimeEnv });
    const port = Number(new URL(base).port);
    const raw = (path, host, method = "GET", headers = {}) => new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path, method, agent: false,
        headers: { Host: host, Origin: `http://${host}`, "X-MCR-Request": "1", ...headers } }, (res) => {
        let body = "";
        res.on("data", (chunk) => { body += chunk; });
        res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
      });
      req.on("error", reject); req.end();
    });
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
    if (runtimeEnv.MCR_BIND === "0.0.0.0") hosts.push(`192.0.2.20:${port}`, `trusted.example:${port}`, `mcr:${port}`);
    for (const host of hosts) {
      assert.equal((await raw("/api/health", host)).status, 200);
      const metadata = await raw("/api/qa-accounts", host);
      assert.equal(metadata.status, 200);
      assert.equal(metadata.headers["cache-control"], "no-store, private");
      assert.equal(JSON.parse(metadata.body).accounts[0].id, "qa1");
      assert.equal(metadata.body.includes(secret), false);
      assert.equal((await raw("/api/qa-accounts/qa1/reveal", host)).status, 405);
      for (const headers of [{ Origin: "http://evil.example" }, { Origin: "" }, { "X-MCR-Request": "" }]) {
        const denied = await raw("/api/qa-accounts/qa1/reveal", host, "POST", headers);
        assert.equal(denied.status, 403);
        assert.equal(denied.body.includes(secret), false);
      }
      const revealed = await raw("/api/qa-accounts/qa1/reveal", host, "POST");
      assert.equal(revealed.status, 200);
      assert.equal(revealed.headers["cache-control"], "no-store, private");
      assert.deepEqual(JSON.parse(revealed.body), { id: "qa1", password: secret });
    }
    for (const host of [`evil.example:${port}`, `198.51.100.20:${port}`]) {
      for (const [path, method] of [["/api/health", "GET"], ["/api/qa-accounts", "GET"], ["/api/qa-accounts/qa1/reveal", "POST"]]) {
        const denied = await raw(path, host, method);
        assert.equal(denied.status, 421);
        assert.equal(denied.body.includes(secret), false);
      }
    }
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve)); server = null;
    rmSync(directory, { recursive: true, force: true }); directory = null;
  }
  const base = await fixture({ runtimeEnv: native });
  assert.equal((await fetch(`${base}/api/qa-accounts`)).status, 200);
});

test("the explicit internal Docker proxy host can reveal; chunked bodies cannot", async () => {
  const base = await fixture({ bind: "0.0.0.0" });
  const port = Number(new URL(base).port);
  const host = `mcr:${port}`;
  const raw = (chunked) => new Promise((resolve, reject) => {
    const req = request({ host: "127.0.0.1", port, path: "/api/qa-accounts/qa1/reveal", method: "POST", agent: false,
      headers: { Host: host, Origin: `http://${host}`, "X-MCR-Request": "1", ...(chunked ? { "Transfer-Encoding": "chunked" } : {}) } }, (res) => {
      let body = "";res.on("data", (chunk) => { body += chunk; });res.on("end", () => resolve({ status: res.statusCode, body }));
    });req.on("error", reject);if (chunked) req.write("x");req.end();
  });
  const allowed = await raw(false);
  assert.equal(allowed.status, 200);
  assert.deepEqual(JSON.parse(allowed.body), { id: "qa1", password: secret });
  const denied = await raw(true);
  assert.equal(denied.status, 413);
  assert.equal(denied.body.includes(secret), false);
});

async function checkFixture({ bind = "127.0.0.1", runtimeEnv, accounts, configOverrides = {}, requestImpl, clock } = {}) {
  directory = mkdtempSync(join(tmpdir(), "qa-check-http-"));
  const file = join(directory, ".accounts.json");
  const defaultAccounts = accounts ?? [
    { id: "qa_admin", environment: "stage", label: "ROLE_ADMIN", username: "admin@example.invalid", role: "role_admin", password: "correct-horse-1" },
    { id: "qa_mail", environment: "stage", label: "IMAP mailbox: admin", username: "admin@example.invalid", role: "Test mail: INBOX / Sent", password: "mailbox-horse-2" },
  ];
  writeFileSync(file, JSON.stringify({ version: 1, accounts: defaultAccounts }), { mode: 0o600 });
  chmodSync(file, 0o600);
  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  const config = loadConfig({
    env: {
      MCR_STAGE_BASE_URL: "https://stage.example.test",
      ...runtimeEnv,
      MCR_PROJECT_ROOT: directory,
    },
  });
  const effectiveConfig = { ...config, ...configOverrides };
  const targets = resolveTargets(effectiveConfig);
  const now = clock ?? (() => Date.UTC(2026, 11, 25, 12, 0, 0));
  const wait = async () => {};
  server.on("request", createHandler({
    port,
    bind: runtimeEnv ? config.bind : bind,
    hostNames: runtimeEnv ? config.hostNames : ["trusted.example", "mcr"],
    frontendDir: directory,
    collector: { health: () => ({ ok: true }), view: () => ({ snapshot: { safe: true }, freshness: {} }) },
    services: { handle: async () => ({ status: 200, body: { environments: [] } }) },
    qaAccounts: createQaAccountsRoute({
      accountsFile: file,
      targets,
      signIn: createSignIn({ targets, request: requestImpl, now, wait }),
      now,
      wait,
    }),
  }));
  return `http://127.0.0.1:${port}`;
}

test("POST /api/qa-accounts/<id>/check enforces every reveal guard (Host, GET, Origin, X-MCR-Request, body, chunked)", async () => {
  let upstreamCalls = 0;
  const base = await checkFixture({
    bind: "0.0.0.0",
    requestImpl: async (req) => {
      upstreamCalls += 1;
      if (req.method === "GET") return { status: 200, headers: {}, body: JSON.stringify({ ts0: 1700000000, ts: 1700000000, nonce: "n1", sig: "s1" }) };
      if (req.url.endsWith("/api/login")) return { status: 200, headers: { "set-cookie": ["__Host-bx_session=http-cookie-1"] }, body: "{}" };
      return { status: 204, headers: {}, body: "" };
    },
  });
  const port = Number(new URL(base).port);
  const url = `${base}/api/qa-accounts/qa_admin/check`;

  const raw = (host, method, headers = {}, chunked = false) => new Promise((resolve, reject) => {
    const req = request({
      host: "127.0.0.1",
      port,
      path: "/api/qa-accounts/qa_admin/check",
      method,
      agent: false,
      headers: { Host: host, ...headers, ...(chunked ? { "Transfer-Encoding": "chunked" } : {}) },
    }, (res) => {
      let body = "";
      res.on("data", (chunk) => { body += chunk; });
      res.on("end", () => resolve({ status: res.statusCode, body, headers: res.headers }));
    });
    req.on("error", reject);
    if (chunked) req.write("x");
    req.end();
  });

  // Unknown host -> 421
  for (const host of [`evil.example:${port}`, `198.51.100.20:${port}`]) {
    const denied = await raw(host, "POST", { Origin: `http://${host}`, "X-MCR-Request": "1" });
    assert.equal(denied.status, 421);
  }

  // GET -> 405
  assert.equal((await fetch(url)).status, 405);

  // Missing or wrong Origin / X-MCR-Request -> 403
  for (const headers of [
    {},
    { Origin: base },
    { "X-MCR-Request": "1" },
    { Origin: "http://foreign.example", "X-MCR-Request": "1" },
    { Origin: `${base}0`, "X-MCR-Request": "1" },
    { Origin: base, "X-MCR-Request": "0" },
  ]) {
    const denied = await fetch(url, { method: "POST", headers });
    assert.equal(denied.status, 403);
    assert.equal(denied.headers.get("cache-control"), "no-store, private");
  }

  // Body or chunked body -> 413
  const validHeaders = { Origin: base, "X-MCR-Request": "1" };
  assert.equal((await fetch(url, { method: "POST", headers: validHeaders, body: "{}" })).status, 413);
  assert.equal((await raw(`mcr:${port}`, "POST", { Origin: `http://mcr:${port}`, "X-MCR-Request": "1" }, true)).status, 413);
  assert.equal(upstreamCalls, 0, "refused requests never contact the target environment");

  // Allowed LAN/Docker host with exact Origin, X-MCR-Request and empty body -> 200
  const allowed = await raw(`mcr:${port}`, "POST", { Origin: `http://mcr:${port}`, "X-MCR-Request": "1" });
  assert.equal(allowed.status, 200);
  assert.equal(allowed.headers["cache-control"], "no-store, private");
  assert.deepEqual(JSON.parse(allowed.body), {
    id: "qa_admin",
    result: "works",
    checkedAt: new Date(Date.UTC(2026, 11, 25, 12, 0, 0)).toISOString(),
  });
  assert.equal(upstreamCalls, 3);
});

test("HTTP check handles mailbox 400, unknown 404, cooldown 429 and leaks no canaries", async () => {
  const canaries = ["correct-horse-1", "canary-cookie-word", "canary-token-word", "canary-body-word"];
  let clock = Date.UTC(2026, 11, 25, 12, 0, 0);
  let shouldThrow = false;
  const base = await checkFixture({
    clock: () => clock,
    requestImpl: async (req) => {
      if (shouldThrow) throw new Error(`boom ${canaries.join(" ")}`);
      if (req.method === "GET") {
        return { status: 200, headers: {}, body: JSON.stringify({ ts0: 1700000000, ts: 1700000000, nonce: canaries[2], sig: `${canaries[2]}-sig` }) };
      }
      if (req.url.endsWith("/api/login")) {
        return { status: 200, headers: { "set-cookie": [`__Host-bx_session=${canaries[1]}; Path=/; HttpOnly`] }, body: JSON.stringify({ secret: canaries[3] }) };
      }
      return { status: 204, headers: {}, body: canaries[3] };
    },
  });
  const headers = { Origin: base, "X-MCR-Request": "1" };

  const meta = await fetch(`${base}/api/qa-accounts`);
  assert.equal(meta.status, 200);
  const metaBody = await meta.json();
  assert.equal(metaBody.signIn.stage, "https://stage.example.test/admin/login");

  const mailbox = await fetch(`${base}/api/qa-accounts/qa_mail/check`, { method: "POST", headers });
  assert.equal(mailbox.status, 400);
  assert.deepEqual(await mailbox.json(), { error: "not a website account" });

  const missing = await fetch(`${base}/api/qa-accounts/no_such_id/check`, { method: "POST", headers });
  assert.equal(missing.status, 404);

  const ok = await fetch(`${base}/api/qa-accounts/qa_admin/check`, { method: "POST", headers });
  assert.equal(ok.status, 200);
  const okText = await ok.text();
  assert.equal(ok.headers.get("cache-control"), "no-store, private");
  assert.deepEqual(JSON.parse(okText), { id: "qa_admin", result: "works", checkedAt: new Date(clock).toISOString() });

  const waitRes = await fetch(`${base}/api/qa-accounts/qa_admin/check`, { method: "POST", headers });
  assert.equal(waitRes.status, 429);
  assert.deepEqual(await waitRes.json(), { error: "wait", retryAfterS: 60 });

  clock += 60_000;
  shouldThrow = true;
  const failed = await fetch(`${base}/api/qa-accounts/qa_admin/check`, { method: "POST", headers });
  assert.equal(failed.status, 200);
  const failedText = await failed.text();
  assert.deepEqual(JSON.parse(failedText), { id: "qa_admin", result: "unreachable", checkedAt: new Date(clock).toISOString() });

  const allHttpText = [JSON.stringify(metaBody), okText, failedText].join("\n");
  for (const word of canaries) assert.equal(allHttpText.includes(word), false, word);
});
