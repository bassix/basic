import { afterEach, describe, test } from "node:test";
import assert from "node:assert/strict";
import { chmod, lstat, mkdir, mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { loadConfig } from "../config.mjs";
import { createQaAccountsRoute } from "../qa-accounts.mjs";
import { createSignIn, resolveTargets } from "../qa-sign-in-targets.mjs";

const secret = "dummy-canary-password-4f8b";
const account = { id: "alice_1", environment: "local-native", label: "Local Alice", username: "alice@example.invalid", role: "admin", password: secret };
const document = (accounts = [account]) => JSON.stringify({ version: 1, accounts });

describe("QA accounts route", () => {
  let directory;
  let file;
  afterEach(async () => { if (directory) await rm(directory, { recursive: true, force: true }); directory = undefined; });
  async function fixture(contents = document(), mode = 0o600) {
    directory = await mkdtemp(join(tmpdir(), "qa-accounts-"));
    file = join(directory, "accounts.json");
    await writeFile(file, contents, { mode });
    await chmod(file, mode);
    return file;
  }

  test("metadata is allowlisted; only explicit reveal returns the selected secret", async () => {
    const path = await fixture();
    const route = createQaAccountsRoute({ accountsFile: path });
    const listed = await route.handle("GET", "/api/qa-accounts");
    assert.deepEqual(listed, { status: 200, body: { accounts: [{ id: account.id, environment: account.environment, label: account.label, username: account.username, role: account.role }], signIn: {} } });
    assert.equal(JSON.stringify(listed).includes(secret), false);
    assert.equal(JSON.stringify(listed).includes("password"), false);
    assert.deepEqual(await route.handle("POST", `/api/qa-accounts/${account.id}/reveal`), { status: 200, body: { id: account.id, password: secret } });
    assert.equal((await route.handle("POST", "/api/qa-accounts/missing/reveal")).status, 404);
    assert.equal((await route.handle("GET", `/api/qa-accounts/${account.id}/reveal`)).status, 405);
    assert.equal((await route.handle("POST", `/api/qa-accounts/${account.id}/other`)).status, 404);
  });

  test("trusted-LAN metadata contains all four non-production environments without passwords (#680)", async () => {
    const accounts = ["local-native", "local-docker", "dev", "stage"].map((environment, i) => ({ ...account, id: `qa${i}`, environment }));
    const route = createQaAccountsRoute({ accountsFile: await fixture(document(accounts)) });
    const metadata = await route.handle("GET", "/api/qa-accounts");
    assert.deepEqual(metadata.body.accounts.map(({ environment }) => environment), accounts.map(({ environment }) => environment));
    assert.equal(JSON.stringify(metadata).includes(secret), false);
    for (const item of accounts) {
      assert.deepEqual(await route.handle("POST", `/api/qa-accounts/${item.id}/reveal`), { status: 200, body: { id: item.id, password: secret } });
    }
  });

  test("missing and invalid files return generic errors without creating or changing data", async () => {
    directory = await mkdtemp(join(tmpdir(), "qa-accounts-"));
    file = join(directory, "absent.json");
    const route = createQaAccountsRoute({ accountsFile: file });
    assert.deepEqual(await route.handle("GET", "/api/qa-accounts"), { status: 503, body: { error: "not_configured" } });
    await assert.rejects(lstat(file), { code: "ENOENT" });
    await writeFile(file, `{"version":1,"accounts":[${secret}]}`, { mode: 0o600 });
    await chmod(file, 0o600);
    const before = await readFile(file);
    const result = await route.handle("GET", "/api/qa-accounts");
    assert.deepEqual(result, { status: 503, body: { error: "invalid" } });
    assert.equal(JSON.stringify(result).includes(secret), false);
    assert.deepEqual(await readFile(file), before);
  });

  test("rejects unsafe files and schemas without leaking contents", async () => {
    const cases = [
      [document([{ ...account, environment: "prod" }]), 0o600],
      [document([{ ...account, surprise: secret }]), 0o600],
      [document([account, account]), 0o600],
      [document([null]), 0o600],
      [document([{ ...account, label: "a\nb" }]), 0o600],
      [document([{ ...account, password: "short" }]), 0o600],
      ["{" + secret, 0o600],
      [document(), 0o644],
      ["x".repeat(65537), 0o600],
    ];
    for (const [contents, mode] of cases) {
      const path = await fixture(contents, mode);
      const route = createQaAccountsRoute({ accountsFile: path });
      const response = await route.handle("GET", "/api/qa-accounts");
      assert.equal(response.status, 503);
      assert.equal(JSON.stringify(response).includes(secret), false);
      await rm(directory, { recursive: true, force: true });
      directory = undefined;
    }
    const path = await fixture();
    const link = join(directory, "link.json");
    await symlink(path, link);
    assert.deepEqual(await createQaAccountsRoute({ accountsFile: link }).handle("GET", "/api/qa-accounts"), { status: 503, body: { error: "invalid" } });
    const subdir = join(directory, "directory.json");
    await mkdir(subdir);
    assert.deepEqual(await createQaAccountsRoute({ accountsFile: subdir }).handle("GET", "/api/qa-accounts"), { status: 503, body: { error: "invalid" } });
  });

  test("rereads the file for each request and recognizes only QA paths", async () => {
    const path = await fixture(document([]));
    const route = createQaAccountsRoute({ accountsFile: path });
    assert.equal(route.isQaPath("/api/qa-accounts"), true);
    assert.equal(route.isQaPath("/api/qa-accounts/a/reveal"), true);
    assert.equal(route.isQaPath("/api/qa-accounts-evil"), false);
    assert.deepEqual(await route.handle("GET", "/api/qa-accounts"), { status: 200, body: { accounts: [], signIn: {} } });
    await writeFile(path, document([account]));
    await chmod(path, 0o600);
    assert.equal((await route.handle("GET", "/api/qa-accounts")).body.accounts.length, 1);
    assert.deepEqual(await route.handle("POST", "/api/qa-accounts/%2e%2e/reveal"), { status: 404, body: { error: "Not found" } });
  });
});

test("owner-read-only files work and password character limits count Unicode code points", async () => {
  const directory = await mkdtemp(join(tmpdir(), "qa-unicode-"));
  const file = join(directory, ".accounts.json");
  try {
    const password = "😀".repeat(128);
    await writeFile(file, document([{ ...account, password }]), { mode: 0o400 });
    await chmod(file, 0o400);
    const route = createQaAccountsRoute({ accountsFile: file });
    assert.equal((await route.handle("GET", "/api/qa-accounts")).status, 200);
    assert.equal((await route.handle("POST", `/api/qa-accounts/${account.id}/reveal`)).body.password, password);
    await chmod(file, 0o600);
    const invalidUtf8 = Buffer.concat([Buffer.from('{"version":1,"accounts":[{"id":"x","environment":"dev","label":"x","username":"x","role":"x","password":"dummy-pass-'), Buffer.from([255]), Buffer.from('"}]}')]);
    await writeFile(file, invalidUtf8);
    assert.deepEqual(await route.handle("GET", "/api/qa-accounts"), { status: 503, body: { error: "invalid" } });
  } finally { await rm(directory, { recursive: true, force: true }); }
});

describe("QA accounts signIn origins and POST /check", () => {
  const T0 = Date.UTC(2026, 11, 25, 11, 0, 0);
  const TOKEN = { ts0: 1700000000, ts: 1700000000, nonce: "token-nonce-1", sig: "token-sig-1" };
  let directory;

  afterEach(async () => {
    if (directory) await rm(directory, { recursive: true, force: true });
    directory = undefined;
  });

  async function writeFixture(accounts) {
    directory = await mkdtemp(join(tmpdir(), "qa-check-"));
    const file = join(directory, "accounts.json");
    await writeFile(file, JSON.stringify({ version: 1, accounts }), { mode: 0o600 });
    await chmod(file, 0o600);
    return file;
  }

  function createRoute({ accountsFile, config = null, request = null, now = null, wait = undefined }) {
    const targets = resolveTargets(config);
    return createQaAccountsRoute({
      accountsFile,
      targets,
      signIn: createSignIn({ targets, request, now, wait }),
      now,
      wait,
    });
  }

  test("GET /api/qa-accounts includes signIn URLs from configured service origins and omits unconfigured or prod ones", async () => {
    const file = await writeFixture([]);
    const mcrDir = join(directory, "mcr");
    await mkdir(mcrDir);
    const fullConfig = loadConfig({
      env: {
        NATIVE_ADMIN_PORT: "15253",
        CADDY_PORT: "18443",
        MCR_DEV_BASE_URL: "https://dev.example.test",
        DEPLOY_BASSLAB_URL_STAGE: "https://stage.example.test:20443",
        MCR_PROD_BASE_URL: "https://prod.example.test",
      },
      mcrDir,
    });
    const listed = await createRoute({ accountsFile: file, config: fullConfig }).handle("GET", "/api/qa-accounts");
    assert.equal(listed.status, 200);
    assert.deepEqual(listed.body.signIn, {
      "local-native": "http://localhost:15253/admin/login",
      "local-docker": "https://localhost:18443/admin/login",
      dev: "https://dev.example.test/admin/login",
      stage: "https://stage.example.test:20443/admin/login",
    });
    assert.equal(Object.hasOwn(listed.body.signIn, "prod"), false);

    const partialConfig = {
      services: {
        caddyPort: "",
        native: { adminPort: "" },
        environments: { dev: "https://dev.example.test/sub/", stage: "javascript:alert(1)" },
      },
    };
    const partial = await createRoute({ accountsFile: file, config: partialConfig }).handle("GET", "/api/qa-accounts");
    assert.deepEqual(partial.body.signIn, { dev: "https://dev.example.test/admin/login" });
  });

  test("checks website role accounts across results and rejects mailboxes, other roles, unknown ids and GET", async () => {
    const accounts = [
      { id: "qa-admin-dev", environment: "dev", label: "ROLE_ADMIN", username: "admin@example.invalid", role: "role_admin", password: "correct-horse-1" },
      { id: "qa-editorial-dev", environment: "dev", label: "ROLE_EDITORIAL", username: "editor@example.invalid", role: "role_editorial", password: "maple-river-2" },
      { id: "qa-contact-dev", environment: "dev", label: "ROLE_CONTACT", username: "contact@example.invalid", role: "role_contact", password: "pebble-cloud-3" },
      { id: "qa-admin-stage", environment: "stage", label: "ROLE_ADMIN", username: "stage@example.invalid", role: "role_admin", password: "winter-forest-4" },
      { id: "mail-imap-admin-dev", environment: "dev", label: "IMAP mailbox: admin", username: "admin@example.invalid", role: "Test mail: INBOX / Sent", password: "mailbox-word-5" },
      { id: "custom-dev", environment: "dev", label: "Other", username: "other@example.invalid", role: "admin", password: "other-secret-6" },
    ];
    const file = await writeFixture(accounts);
    const config = {
      services: {
        caddyPort: "",
        native: { adminPort: "" },
        environments: { dev: "https://dev.example.test", stage: "" },
      },
    };
    const statuses = {
      "admin@example.invalid": 200,
      "editor@example.invalid": 401,
      "contact@example.invalid": 429,
    };
    const seen = [];
    let clock = T0;
    const route = createRoute({
      accountsFile: file,
      config,
      now: () => clock,
      wait: async (ms) => { clock += ms; },
      request: async (req) => {
        seen.push(`${req.method} ${req.url}`);
        if (req.method === "GET") return { status: 200, headers: {}, body: JSON.stringify(TOKEN) };
        if (req.url.endsWith("/api/login")) {
          const email = JSON.parse(req.body).email;
          return { status: statuses[email], headers: { "set-cookie": ["__Host-bx_session=session-check-1; Path=/; HttpOnly"] }, body: "{}" };
        }
        return { status: 204, headers: {}, body: "" };
      },
    });

    assert.deepEqual(await route.handle("GET", "/api/qa-accounts/qa-admin-dev/check"), { status: 405, body: { error: "POST only" } });
    assert.deepEqual(await route.handle("POST", "/api/qa-accounts/unknown-id/check"), { status: 404, body: { error: "Not found" } });
    assert.deepEqual(await route.handle("POST", "/api/qa-accounts/mail-imap-admin-dev/check"), { status: 400, body: { error: "not a website account" } });
    assert.deepEqual(await route.handle("POST", "/api/qa-accounts/custom-dev/check"), { status: 400, body: { error: "not a website account" } });
    assert.deepEqual(seen, [], "rejected requests never call upstream");

    const noOrigin = await route.handle("POST", "/api/qa-accounts/qa-admin-stage/check");
    assert.deepEqual(noOrigin, { status: 200, body: { id: "qa-admin-stage", result: "unreachable", checkedAt: new Date(T0).toISOString() } });
    assert.deepEqual(seen, [], "unconfigured origin yields unreachable without a request");

    const works = await route.handle("POST", "/api/qa-accounts/qa-admin-dev/check");
    assert.deepEqual(works, { status: 200, body: { id: "qa-admin-dev", result: "works", checkedAt: new Date(T0 + 3000).toISOString() } });

    const refused = await route.handle("POST", "/api/qa-accounts/qa-editorial-dev/check");
    assert.deepEqual(refused, { status: 200, body: { id: "qa-editorial-dev", result: "refused", checkedAt: new Date(T0 + 6000).toISOString() } });

    const locked = await route.handle("POST", "/api/qa-accounts/qa-contact-dev/check");
    assert.deepEqual(locked, { status: 200, body: { id: "qa-contact-dev", result: "locked", checkedAt: new Date(T0 + 9000).toISOString() } });

    assert.deepEqual(seen, [
      "GET https://dev.example.test/api/forms/token?form=login",
      "POST https://dev.example.test/api/login",
      "POST https://dev.example.test/api/logout",
      "GET https://dev.example.test/api/forms/token?form=login",
      "POST https://dev.example.test/api/login",
      "GET https://dev.example.test/api/forms/token?form=login",
      "POST https://dev.example.test/api/login",
    ]);
  });

  test("enforces one in-flight check per account (409 busy) while another account can still run", async () => {
    const accounts = [
      { id: "qa-a", environment: "dev", label: "ROLE_ADMIN", username: "a@example.invalid", role: "role_admin", password: "correct-horse-1" },
      { id: "qa-b", environment: "dev", label: "ROLE_EDITORIAL", username: "b@example.invalid", role: "role_editorial", password: "maple-river-2" },
    ];
    const file = await writeFixture(accounts);
    const config = { services: { environments: { dev: "https://dev.example.test" } } };
    let release;
    let entered;
    const reached = new Promise((resolve) => { entered = resolve; });
    const gate = new Promise((resolve) => { release = resolve; });
    let loginCalls = 0;

    const route = createRoute({
      accountsFile: file,
      config,
      now: () => T0,
      wait: async () => {},
      request: async (req) => {
        if (req.method === "GET") return { status: 200, headers: {}, body: JSON.stringify(TOKEN) };
        if (req.url.endsWith("/api/login")) {
          loginCalls += 1;
          const email = JSON.parse(req.body).email;
          if (email === "a@example.invalid") {
            entered();
            await gate;
          }
          return { status: 200, headers: { "set-cookie": ["__Host-bx_session=cookie-busy"] }, body: "{}" };
        }
        return { status: 204, headers: {}, body: "" };
      },
    });

    const first = route.handle("POST", "/api/qa-accounts/qa-a/check");
    await reached;
    assert.deepEqual(await route.handle("POST", "/api/qa-accounts/qa-a/check"), { status: 409, body: { error: "busy" } });
    assert.equal((await route.handle("POST", "/api/qa-accounts/qa-b/check")).status, 200);
    release();
    assert.deepEqual(await first, { status: 200, body: { id: "qa-a", result: "works", checkedAt: new Date(T0).toISOString() } });
    assert.equal(loginCalls, 2);
  });

  test("enforces a 60-second cooldown after each check ends, regardless of result", async () => {
    const accounts = [
      { id: "qa-cool", environment: "dev", label: "ROLE_ADMIN", username: "cool@example.invalid", role: "role_admin", password: "correct-horse-1" },
    ];
    const file = await writeFixture(accounts);
    const config = { services: { environments: { dev: "https://dev.example.test" } } };
    let clock = T0;
    const nextStatuses = [200, 401, 429, 503];
    let index = 0;

    const route = createRoute({
      accountsFile: file,
      config,
      now: () => clock,
      wait: async (ms) => { clock += ms; },
      request: async (req) => {
        if (req.method === "GET") return { status: 200, headers: {}, body: JSON.stringify(TOKEN) };
        if (req.url.endsWith("/api/login")) {
          return { status: nextStatuses[index], headers: { "set-cookie": ["__Host-bx_session=cool-cookie"] }, body: "{}" };
        }
        return { status: 204, headers: {}, body: "" };
      },
    });

    for (const expected of ["works", "refused", "locked", "unreachable"]) {
      const done = await route.handle("POST", "/api/qa-accounts/qa-cool/check");
      assert.equal(done.status, 200);
      assert.equal(done.body.result, expected);
      const endedAt = clock;

      assert.deepEqual(await route.handle("POST", "/api/qa-accounts/qa-cool/check"), { status: 429, body: { error: "wait", retryAfterS: 60 } });
      clock = endedAt + 30_500;
      assert.deepEqual(await route.handle("POST", "/api/qa-accounts/qa-cool/check"), { status: 429, body: { error: "wait", retryAfterS: 30 } });
      clock = endedAt + 59_999;
      assert.deepEqual(await route.handle("POST", "/api/qa-accounts/qa-cool/check"), { status: 429, body: { error: "wait", retryAfterS: 1 } });

      clock = endedAt + 60_000;
      index += 1;
    }
  });

  test("Docker probe mode keeps browser signIn origin and sends Host/probe origin on check", async () => {
    const file = await writeFixture([
      { id: "qa-docker", environment: "local-docker", label: "ROLE_ADMIN", username: "docker@example.invalid", role: "role_admin", password: "correct-horse-1" },
    ]);
    const mcrDir = join(directory, "mcr");
    await mkdir(mcrDir);
    const config = loadConfig({
      env: { CADDY_PORT: "10210", MCR_PROBE_MODE: "docker", MCR_PROBE_HOST: "host.docker.internal" },
      mcrDir,
    });
    const requests = [];
    const route = createRoute({
      accountsFile: file,
      config,
      now: () => T0,
      wait: async () => {},
      request: async (req) => {
        requests.push(req);
        if (req.method === "GET") return { status: 200, headers: {}, body: JSON.stringify(TOKEN) };
        if (req.url.endsWith("/api/login")) return { status: 200, headers: { "set-cookie": ["__Host-bx_session=docker-cookie"] }, body: "{}" };
        return { status: 204, headers: {}, body: "" };
      },
    });
    const listed = await route.handle("GET", "/api/qa-accounts");
    assert.equal(listed.body.signIn["local-docker"], "https://localhost:10210/admin/login");
    const checked = await route.handle("POST", "/api/qa-accounts/qa-docker/check");
    assert.equal(checked.body.result, "works");
    assert.equal(requests[1].url, "https://caddy:8443/api/login");
    assert.equal(requests[1].hostHeader, "localhost:8443");
    assert.equal(requests[1].headers.Origin, "https://localhost:10210");
  });

  test("canaries for password, cookie, token and answer body never leave the route or log output, even on thrown errors", async () => {
    const canaries = {
      password: "correct-horse-1",
      cookie: "canary-cookie-word",
      token: "canary-token-word",
      body: "canary-body-word",
    };
    const file = await writeFixture([
      { id: "qa-canary", environment: "dev", label: "ROLE_ADMIN", username: "canary@example.invalid", role: "role_admin", password: canaries.password },
    ]);
    const config = { services: { environments: { dev: "https://dev.example.test" } } };
    let clock = T0;
    let mode = "works";
    const route = createRoute({
      accountsFile: file,
      config,
      now: () => clock,
      wait: async () => {},
      request: async (req) => {
        if (mode === "throw-token") throw new Error(`token error ${Object.values(canaries).join(" ")}`);
        if (req.method === "GET") {
          return {
            status: 200,
            headers: {},
            body: JSON.stringify({ ts0: 1700000000, ts: 1700000000, nonce: canaries.token, sig: `${canaries.token}-sig`, extra: canaries.body }),
          };
        }
        if (req.url.endsWith("/api/login")) {
          if (mode === "throw-login") throw new Error(`login error ${Object.values(canaries).join(" ")}`);
          return {
            status: mode === "refused" ? 401 : 200,
            headers: { "set-cookie": [`__Host-bx_session=${canaries.cookie}; Path=/; HttpOnly`] },
            body: JSON.stringify({ detail: canaries.body, leaked: Object.values(canaries).join(" ") }),
          };
        }
        if (mode === "throw-logout") throw new Error(`logout error ${Object.values(canaries).join(" ")}`);
        return { status: 200, headers: {}, body: canaries.body };
      },
    });

    const captured = [];
    const origLog = console.log;
    const origError = console.error;
    const origWarn = console.warn;
    const origInfo = console.info;
    const origStdout = process.stdout.write;
    const origStderr = process.stderr.write;
    console.log = (...args) => { captured.push(args.join(" ")); };
    console.error = (...args) => { captured.push(args.join(" ")); };
    console.warn = (...args) => { captured.push(args.join(" ")); };
    console.info = (...args) => { captured.push(args.join(" ")); };
    process.stdout.write = function (chunk, ...rest) { captured.push(String(chunk)); return origStdout.call(this, chunk, ...rest); };
    process.stderr.write = function (chunk, ...rest) { captured.push(String(chunk)); return origStderr.call(this, chunk, ...rest); };

    const outputs = [];
    try {
      for (const nextMode of ["works", "refused", "throw-token", "throw-login", "throw-logout"]) {
        mode = nextMode;
        outputs.push(JSON.stringify(await route.handle("POST", "/api/qa-accounts/qa-canary/check")));
        outputs.push(JSON.stringify(await route.handle("POST", "/api/qa-accounts/qa-canary/check")));
        outputs.push(JSON.stringify(await route.handle("GET", "/api/qa-accounts")));
        clock += 60_000;
      }
    } finally {
      console.log = origLog;
      console.error = origError;
      console.warn = origWarn;
      console.info = origInfo;
      process.stdout.write = origStdout;
      process.stderr.write = origStderr;
    }

    const everything = [...outputs, ...captured].join("\n");
    for (const [name, word] of Object.entries(canaries)) {
      assert.equal(everything.includes(word), false, `${name} canary leaked`);
    }
  });

  test("returns unreachable without calling signIn when signIn is omitted or target is missing", async () => {
    const file = await writeFixture([
      { id: "qa-admin-dev", environment: "dev", label: "ROLE_ADMIN", username: "admin@example.invalid", role: "role_admin", password: "correct-horse-1" },
      { id: "qa-admin-stage", environment: "stage", label: "ROLE_ADMIN", username: "stage@example.invalid", role: "role_admin", password: "winter-forest-4" },
    ]);
    const targets = new Map([
      ["dev", { origin: "https://dev.example.test", connectOrigin: "https://dev.example.test", hostHeader: null }],
    ]);

    const withoutSignIn = createQaAccountsRoute({ accountsFile: file, targets, now: () => T0 });
    assert.deepEqual((await withoutSignIn.handle("GET", "/api/qa-accounts")).body.signIn, {
      dev: "https://dev.example.test/admin/login",
    });
    assert.deepEqual(await withoutSignIn.handle("POST", "/api/qa-accounts/qa-admin-dev/check"), {
      status: 200,
      body: { id: "qa-admin-dev", result: "unreachable", checkedAt: new Date(T0).toISOString() },
    });

    let called = false;
    const missingTarget = createQaAccountsRoute({
      accountsFile: file,
      targets,
      signIn: async () => {
        called = true;
        return { result: "works", checkedAt: new Date(T0).toISOString() };
      },
      now: () => T0,
    });
    assert.deepEqual(await missingTarget.handle("POST", "/api/qa-accounts/qa-admin-stage/check"), {
      status: 200,
      body: { id: "qa-admin-stage", result: "unreachable", checkedAt: new Date(T0).toISOString() },
    });
    assert.equal(called, false);
  });
});
