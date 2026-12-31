import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer as createHttpServer } from "node:http";
import { createServer as createNetServer } from "node:net";
import {
  createSignInRequest,
  extractSessionCookie,
  REQUEST_TIMEOUT_MS,
  signInOnce,
  tlsOptionsFor,
  TOKEN_WAIT_MS,
} from "../qa-sign-in.mjs";
import { createSignIn, resolveTargets } from "../qa-sign-in-targets.mjs";

const ORIGIN = "https://stage.example.test";
const TOKEN = { ts0: 1700000000, ts: 1700000000, nonce: "canary-token-nonce", sig: "canary-token-sig" };
const T0 = Date.UTC(2026, 11, 25, 10, 0, 0);

function tokenAnswer(overrides = {}) {
  return { status: 200, headers: {}, body: JSON.stringify(TOKEN), ...overrides };
}

describe("signInOnce", () => {
  test("follows token -> 3 s wait -> login -> logout with active session cookie on 200", async () => {
    const events = [];
    let clock = T0;
    const result = await signInOnce({
      origin: ORIGIN,
      username: "admin@example.invalid",
      password: "correct-horse-1",
      now: () => clock,
      wait: async (ms) => {
        events.push({ kind: "wait", ms });
        clock += ms;
      },
      request: async (req) => {
        events.push({ kind: "request", method: req.method, url: req.url, headers: req.headers, body: req.body, timeoutMs: req.timeoutMs });
        if (req.method === "GET") return tokenAnswer();
        if (req.url.endsWith("/api/login")) {
          return {
            status: 200,
            headers: {
              "set-cookie": [
                "__Host-bx_remember=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0; path=/; secure; httponly; samesite=strict",
                "__Host-bx_session=canary-cookie-1; path=/; secure; httponly; samesite=strict",
              ],
            },
            body: JSON.stringify({ id: "u1", email: "admin@example.invalid" }),
          };
        }
        return { status: 204, headers: {}, body: "" };
      },
    });

    assert.deepEqual(result, { result: "works", checkedAt: new Date(T0 + TOKEN_WAIT_MS).toISOString() });
    assert.equal(events.length, 4);

    assert.equal(events[0].kind, "request");
    assert.equal(events[0].method, "GET");
    assert.equal(events[0].url, `${ORIGIN}/api/forms/token?form=login`);
    assert.equal(events[0].headers.Accept, "application/json");
    assert.equal(events[0].timeoutMs, REQUEST_TIMEOUT_MS);

    assert.deepEqual(events[1], { kind: "wait", ms: 3000 });

    assert.equal(events[2].kind, "request");
    assert.equal(events[2].method, "POST");
    assert.equal(events[2].url, `${ORIGIN}/api/login`);
    assert.equal(events[2].headers.Origin, ORIGIN);
    assert.equal(events[2].headers.Accept, "application/json");
    assert.equal(events[2].headers["Content-Type"], "application/json");
    assert.deepEqual(JSON.parse(events[2].body), {
      email: "admin@example.invalid",
      password: "correct-horse-1",
      hp: "",
      ts0: TOKEN.ts0,
      ts: TOKEN.ts,
      nonce: TOKEN.nonce,
      sig: TOKEN.sig,
    });

    assert.equal(events[3].kind, "request");
    assert.equal(events[3].method, "POST");
    assert.equal(events[3].url, `${ORIGIN}/api/logout`);
    assert.equal(events[3].headers.Origin, ORIGIN);
    assert.equal(events[3].headers.Cookie, "__Host-bx_session=canary-cookie-1");
  });

  test("maps 204 to works and still signs out; failed sign-out keeps works", async () => {
    for (const logoutBehaviour of [
      async () => ({ status: 500, headers: {}, body: "failed" }),
      async () => { throw new Error("logout network down"); },
    ]) {
      const seen = [];
      const result = await signInOnce({
        origin: ORIGIN,
        username: "editor@example.invalid",
        password: "maple-river-2",
        now: () => T0,
        wait: async () => {},
        request: async (req) => {
          seen.push(`${req.method} ${req.url}`);
          if (req.method === "GET") return tokenAnswer();
          if (req.url.endsWith("/api/login")) {
            return { status: 204, headers: { "Set-Cookie": "bx_session=cookie-204; Path=/; HttpOnly" }, body: "" };
          }
          return logoutBehaviour(req);
        },
      });
      assert.deepEqual(result, { result: "works", checkedAt: new Date(T0).toISOString() });
      assert.deepEqual(seen, [
        `GET ${ORIGIN}/api/forms/token?form=login`,
        `POST ${ORIGIN}/api/login`,
        `POST ${ORIGIN}/api/logout`,
      ]);
    }
  });

  test("maps 401 to refused, 429 to locked, and every other status to unreachable without signing out", async () => {
    const cases = [
      [401, "refused"],
      [429, "locked"],
      [302, "unreachable"],
      [400, "unreachable"],
      [403, "unreachable"],
      [404, "unreachable"],
      [422, "unreachable"],
      [500, "unreachable"],
      [503, "unreachable"],
    ];
    for (const [status, expected] of cases) {
      const urls = [];
      const outcome = await signInOnce({
        origin: ORIGIN,
        username: "user@example.invalid",
        password: "correct-horse-1",
        now: () => T0,
        wait: async () => {},
        request: async (req) => {
          urls.push(req.url);
          if (req.method === "GET") return tokenAnswer();
          return { status, headers: { "set-cookie": ["__Host-bx_session=should-not-use"] }, body: "{}" };
        },
      });
      assert.equal(outcome.result, expected, `status ${status}`);
      assert.equal(outcome.checkedAt, new Date(T0).toISOString());
      assert.deepEqual(urls, [`${ORIGIN}/api/forms/token?form=login`, `${ORIGIN}/api/login`], `no logout on ${status}`);
    }
  });

  test("returns unreachable without waiting or posting when the token request fails or is malformed", async () => {
    const badResponses = [
      async () => ({ status: 503, headers: {}, body: "{}" }),
      async () => ({ status: 302, headers: { location: "/other" }, body: "" }),
      async () => ({ status: 200, headers: {}, body: "not-json" }),
      async () => ({ status: 200, headers: {}, body: JSON.stringify({ ts0: 1, ts: 1, nonce: "only-three" }) }),
      async () => { throw new Error("connection refused"); },
    ];
    for (const responder of badResponses) {
      let waited = false;
      let calls = 0;
      const outcome = await signInOnce({
        origin: ORIGIN,
        username: "user@example.invalid",
        password: "correct-horse-1",
        now: () => T0,
        wait: async () => { waited = true; },
        request: async () => { calls += 1; return responder(); },
      });
      assert.equal(outcome.result, "unreachable");
      assert.equal(calls, 1);
      assert.equal(waited, false);
    }
  });

  test("returns unreachable on invalid origin without calling request or wait", async () => {
    for (const badOrigin of ["", null, "ftp://example.test", "https://user:pass@example.test", "https://example.test/path", "https://example.test?q=1"]) {
      let called = false;
      const outcome = await signInOnce({
        origin: badOrigin,
        username: "user@example.invalid",
        password: "correct-horse-1",
        now: () => T0,
        wait: async () => { called = true; },
        request: async () => { called = true; return tokenAnswer(); },
      });
      assert.equal(outcome.result, "unreachable");
      assert.equal(called, false);
    }
  });

  test("aborts a hanging request at the timeout and returns unreachable", async () => {
    let aborted = false;
    const outcome = await signInOnce({
      origin: ORIGIN,
      username: "user@example.invalid",
      password: "correct-horse-1",
      now: () => T0,
      wait: async () => {},
      timeoutMs: 30,
      request: ({ signal }) => new Promise((_, reject) => {
        signal.addEventListener("abort", () => {
          aborted = true;
          reject(new Error("aborted"));
        });
      }),
    });
    assert.equal(outcome.result, "unreachable");
    assert.equal(aborted, true);
  });

  test("never leaks password, cookie, token or answer body even when request throws them", async () => {
    const canaries = ["correct-horse-1", "canary-cookie-word", "canary-token-word", "canary-body-word"];
    const outcome = await signInOnce({
      origin: ORIGIN,
      username: "user@example.invalid",
      password: canaries[0],
      now: () => T0,
      wait: async () => {},
      request: async (req) => {
        if (req.method === "GET") {
          return { status: 200, headers: {}, body: JSON.stringify({ ts0: 1700000000, ts: 1700000000, nonce: canaries[2], sig: `${canaries[2]}-sig` }) };
        }
        throw new Error(`leaked ${canaries.join(" ")}`);
      },
    });
    assert.equal(outcome.result, "unreachable");
    const serialized = JSON.stringify(outcome);
    for (const word of canaries) assert.equal(serialized.includes(word), false, word);
  });
});

describe("TLS certificate rule and cookie parsing", () => {
  test("accepts own certificates only for configured test-environment origins, never for another host", () => {
    const allowedOrigins = ["https://localhost:10210", "https://dev.example.test", "https://stage.example.test"];
    assert.deepEqual(tlsOptionsFor("https://dev.example.test/api/login", { allowedOrigins }), { rejectUnauthorized: false });
    assert.deepEqual(
      tlsOptionsFor("https://127.0.0.1:10210/api/login", { allowedOrigins: [...allowedOrigins, "https://127.0.0.1:10210"], hostHeader: "localhost:10210" }),
      { rejectUnauthorized: false, servername: "localhost" },
    );
    assert.deepEqual(tlsOptionsFor("https://other.example.test/api/login", { allowedOrigins }), { rejectUnauthorized: true });
    assert.deepEqual(tlsOptionsFor("https://dev.example.test/api/login", {}), { rejectUnauthorized: true });
    assert.deepEqual(tlsOptionsFor("http://localhost:10253/api/login", { allowedOrigins }), {});
  });

  test("extractSessionCookie skips cleared cookies and rejects CRLF", () => {
    assert.equal(
      extractSessionCookie({
        "set-cookie": [
          "__Host-bx_remember=deleted; expires=Thu, 01 Jan 1970 00:00:01 GMT; Max-Age=0; path=/",
          "__Host-bx_session=clean-session-1; Path=/; HttpOnly; Secure; SameSite=Strict",
          "bad=value\r\nInjected: 1",
        ],
      }),
      "__Host-bx_session=clean-session-1",
    );
    assert.equal(extractSessionCookie({ "set-cookie": ["__Host-bx_session=; Max-Age=0"] }), null);
  });
});

describe("createSignInRequest over local HTTP", () => {
  test("completes a full sign-in and sign-out round-trip without following redirects", async () => {
    const received = [];
    const server = createHttpServer((req, res) => {
      const chunks = [];
      req.on("data", (chunk) => chunks.push(chunk));
      req.on("end", () => {
        const body = Buffer.concat(chunks).toString("utf8");
        received.push({ method: req.method, url: req.url, headers: req.headers, body });
        if (req.url === "/api/forms/token?form=login") {
          res.writeHead(200, { "Content-Type": "application/json" });
          return res.end(JSON.stringify(TOKEN));
        }
        if (req.url === "/api/login") {
          res.writeHead(200, {
            "Content-Type": "application/json",
            "Set-Cookie": ["bx_session=live-cookie-1; Path=/; HttpOnly"],
          });
          return res.end(JSON.stringify({ authenticated: true }));
        }
        if (req.url === "/api/logout") {
          res.writeHead(204);
          return res.end();
        }
        res.writeHead(404);
        res.end();
      });
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
    try {
      const outcome = await signInOnce({
        origin,
        username: "admin@example.invalid",
        password: "correct-horse-1",
        request: createSignInRequest({ allowedOrigins: [origin], timeoutMs: 2000 }),
        now: () => T0,
        wait: async () => {},
      });
      assert.deepEqual(outcome, { result: "works", checkedAt: new Date(T0).toISOString() });
      assert.deepEqual(received.map((r) => `${r.method} ${r.url}`), [
        "GET /api/forms/token?form=login",
        "POST /api/login",
        "POST /api/logout",
      ]);
      assert.equal(received[1].headers.origin, origin);
      assert.equal(received[2].headers.origin, origin);
      assert.equal(received[2].headers.cookie, "bx_session=live-cookie-1");
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("does not follow 302 redirects and returns unreachable", async () => {
    const visited = [];
    const server = createHttpServer((req, res) => {
      visited.push(req.url);
      if (req.url === "/api/forms/token?form=login") {
        res.writeHead(200, { "Content-Type": "application/json" });
        return res.end(JSON.stringify(TOKEN));
      }
      res.writeHead(302, { Location: "/redirected-target" });
      res.end();
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
    try {
      const outcome = await signInOnce({
        origin,
        username: "admin@example.invalid",
        password: "correct-horse-1",
        request: createSignInRequest({ allowedOrigins: [origin], timeoutMs: 2000 }),
        now: () => T0,
        wait: async () => {},
      });
      assert.equal(outcome.result, "unreachable");
      assert.deepEqual(visited, ["/api/forms/token?form=login", "/api/login"]);
    } finally {
      server.closeAllConnections?.();
      await new Promise((resolve) => server.close(resolve));
    }
  });

  test("gives up on a hanging socket at the timeout", async () => {
    const sockets = new Set();
    const server = createNetServer((socket) => {
      sockets.add(socket);
      socket.on("close", () => sockets.delete(socket));
    });
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    const { port } = server.address();
    const origin = `http://127.0.0.1:${port}`;
    try {
      const started = Date.now();
      const outcome = await signInOnce({
        origin,
        username: "admin@example.invalid",
        password: "correct-horse-1",
        request: createSignInRequest({ allowedOrigins: [origin], timeoutMs: 80 }),
        now: () => T0,
        wait: async () => {},
        timeoutMs: 80,
      });
      assert.equal(outcome.result, "unreachable");
      assert.ok(Date.now() - started < 1000);
    } finally {
      for (const socket of sockets) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    }
  });
});

describe("resolveTargets and createSignIn", () => {
  test("resolveTargets maps configured non-production environments and omits unconfigured or prod ones", () => {
    assert.equal(resolveTargets(null).size, 0);
    const targets = resolveTargets({
      services: {
        caddyPort: "10210",
        probeMode: "docker",
        probeHost: "127.0.0.1",
        native: { adminPort: "15253" },
        environments: {
          dev: "https://dev.example.test/sub/",
          stage: "",
          prod: "https://prod.example.test",
        },
      },
    });
    assert.deepEqual([...targets.keys()], ["local-native", "local-docker", "dev"]);
    assert.deepEqual(targets.get("local-native"), {
      origin: "http://localhost:15253",
      connectOrigin: "http://127.0.0.1:15253",
      hostHeader: "localhost:15253",
    });
    assert.deepEqual(targets.get("local-docker"), {
      origin: "https://localhost:10210",
      connectOrigin: "https://caddy:8443",
      hostHeader: "localhost:8443",
    });
    assert.deepEqual(targets.get("dev"), {
      origin: "https://dev.example.test",
      connectOrigin: "https://dev.example.test",
      hostHeader: null,
    });
    assert.equal(targets.has("stage"), false);
    assert.equal(targets.has("prod"), false);
  });

  test("createSignIn calls signInOnce with target origin, connectOrigin and hostHeader", async () => {
    const targets = new Map([
      ["local-docker", { origin: "https://localhost:10210", connectOrigin: "https://caddy:8443", hostHeader: "localhost:8443" }],
    ]);
    const requests = [];
    let clock = T0;
    const signIn = createSignIn({
      targets,
      now: () => clock,
      wait: async (ms) => { clock += ms; },
      request: async (req) => {
        requests.push(req);
        if (req.method === "GET") return tokenAnswer();
        if (req.url.endsWith("/api/login")) {
          return { status: 200, headers: { "set-cookie": ["__Host-bx_session=target-cookie-1"] }, body: "{}" };
        }
        return { status: 204, headers: {}, body: "" };
      },
    });

    const outcome = await signIn({
      target: targets.get("local-docker"),
      username: "admin@example.invalid",
      password: "correct-horse-1",
    });
    assert.deepEqual(outcome, { result: "works", checkedAt: new Date(T0 + TOKEN_WAIT_MS).toISOString() });
    assert.equal(requests.length, 3);
    assert.equal(requests[0].url, "https://caddy:8443/api/forms/token?form=login");
    assert.equal(requests[0].hostHeader, "localhost:8443");
    assert.equal(requests[1].url, "https://caddy:8443/api/login");
    assert.equal(requests[1].hostHeader, "localhost:8443");
    assert.equal(requests[1].headers.Origin, "https://localhost:10210");
    assert.equal(requests[2].url, "https://caddy:8443/api/logout");
    assert.equal(requests[2].hostHeader, "localhost:8443");
    assert.equal(requests[2].headers.Origin, "https://localhost:10210");

    const missing = await signIn({ target: null, username: "admin@example.invalid", password: "correct-horse-1" });
    assert.deepEqual(missing, { result: "unreachable", checkedAt: new Date(T0 + TOKEN_WAIT_MS).toISOString() });
    assert.equal(requests.length, 3);
  });
});
