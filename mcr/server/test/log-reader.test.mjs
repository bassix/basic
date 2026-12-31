// Tests for the log reader of issue #46 (R-51-17): paging, one message by event ID, redaction of secrets and host
// paths, no path from the request. The server runs on 127.0.0.1 with an ephemeral port and a real ai-log directory.
import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { mkdirSync, mkdtempSync, renameSync, rmSync, symlinkSync, unlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readAiLog } from "../adapters/ailog.mjs";
import { readLogMessage } from "../adapters/ailog-message.mjs";
import { createHandler } from "../http.mjs";
import { createLogRoutes, LOG_PAGE_SIZE, logPage } from "../routes/log.mjs";
import { createRedactor, MAX_REDACT_BYTES } from "../redact.mjs";

const CANARY = "ghp_" + "C4n4ryT0k3nV4lu3XYZ0123456789";
const ROOT = "/Users/someone/work/basic";

const entry = (minute, sender, recipient, body, extra = "") => `# 2026-10-25 10:${String(minute).padStart(2, "0")}:00 CEST · ${sender} → ${recipient} (model-x)

\`\`\`yaml
session: s-1
turn: ${minute}
issue: 46
event: ${sender === "adam" ? "prompt" : "answer"}
answers: null
${extra}\`\`\`

${body}
`;

describe("Redaction (R-51-17)", () => {
  const redact = createRedactor({ root: ROOT, home: "/Users/someone" });
  test("tokens without a key name, credentials in URLs and private key blocks are replaced", () => {
    const text = [`token ${CANARY}`, "Authorization: token 0123456789abcdef0123", "https://user:hunter22@git.example.test/x", "-----BEGIN RSA PRIVATE KEY-----\nAAAA\n-----END RSA PRIVATE KEY-----", "-----BEGIN EC PRIVATE KEY-----\nopen block"].join("\n");
    const { text: result, withheld } = redact(text);
    assert.equal(withheld, null);
    for (const secret of [CANARY, "0123456789abcdef0123", "hunter22", "AAAA", "open block"]) assert.equal(result.includes(secret), false, secret);
  });

  test("Git SHAs and plain prose stay", () => {
    const text = "Head 8951f9b2c3d4e5f60718293a4b5c6d7e8f901234, the key point is the token budget.";
    assert.deepEqual(redact(text), { text, withheld: null });
  });

  test("the project root, the home directory and other host paths never leave the server", () => {
    const result = redact(`${ROOT}/mcr/server/http.mjs and /Users/someone/.env and /Users/other/secret/plan.md and /private/var/x/tmp.txt and /opt/build/config.json and file:///opt/private-build/credentials.json`).text;
    assert.equal(result, "<project>/mcr/server/http.mjs and ~/.env and …/plan.md and …/tmp.txt and …/config.json and file://…/credentials.json");
  });
});

describe("Budgets of the redaction (R-51-17)", () => {
  const redact = createRedactor({ root: ROOT, home: "/Users/someone" });
  const tok = `TOK${"EN"}`;
  test("the crafted backslash input and 256 KiB finish quickly", () => {
    const started = performance.now();
    redact(`${tok}=\\"${"\\".repeat(44)}x"`);
    redact(`${"word ".repeat(MAX_REDACT_BYTES / 5 - 10)}`);
    redact(`${tok} ${" ".repeat(MAX_REDACT_BYTES / 2 - 20)}`);
    assert.ok(performance.now() - started < 100, "under 100 ms");
  });

  test("above 256 KiB or slower than 100 ms the message is withheld", () => {
    assert.match(redact("x".repeat(MAX_REDACT_BYTES + 1)).withheld, /256 KiB/);
    let t = 0;
    assert.match(redact("plain text", { clock: () => (t += 150) }).withheld, /100 ms/);
  });
});

describe("Reading one message (R-51-17)", () => {
  let root;
  before(() => {
    root = mkdtempSync(join(tmpdir(), "mcr-log-"));
    mkdirSync(join(root, "ai-log"));
    mkdirSync(join(root, "outside"));
    writeFileSync(join(root, "outside", "x.md"), "outside");
    writeFileSync(join(root, "ai-log", "a.md"), entry(1, "adam", "claude-code", "## Task\n\nDo **it**."));
    writeFileSync(join(root, "ai-log", "big.md"), entry(2, "codex", "claude-code", "x".repeat(300 * 1024)));
    symlinkSync(join(root, "outside", "x.md"), join(root, "ai-log", "link.md"));
  });
  after(() => rmSync(root, { recursive: true, force: true }));

  test("the body without header and YAML block; large files are cut and marked", async () => {
    const message = await readLogMessage({ root, file: "ai-log/a.md" });
    assert.deepEqual([message.markdown.trim(), message.truncated], ["## Task\n\nDo **it**.", false]);
    const big = await readLogMessage({ root, file: "ai-log/big.md" });
    assert.equal(big.truncated, true);
    assert.ok(big.markdown.length <= 256 * 1024);
  });

  test("a message in its day folder is read by the same name", async () => {
    const day = join(root, "ai-log", "2026", "10", "24");
    mkdirSync(day, { recursive: true });
    writeFileSync(join(day, "20261024-100000-a-b.md"), entry(1, "adam", "claude-code", "In the day folder."));
    symlinkSync(join(root, "outside", "x.md"), join(day, "20261024-110000-a-b.md"));
    const message = await readLogMessage({ root, file: "ai-log/20261024-100000-a-b.md" });
    assert.equal(message.markdown.trim(), "In the day folder.");
    renameSync(join(root, "ai-log"), join(root, "volume"));
    symlinkSync(join(root, "volume"), join(root, "ai-log"));
    const bodies = await Promise.all(["ai-log/20261024-100000-a-b.md", "ai-log/a.md"].map((file) => readLogMessage({ root, file })));
    assert.deepEqual(bodies.map((body) => body.markdown.trim()), ["In the day folder.", "## Task\n\nDo **it**."], "the log folder as a link");
    unlinkSync(join(root, "ai-log"));
    renameSync(join(root, "volume"), join(root, "ai-log"));
    await assert.rejects(readLogMessage({ root, file: "ai-log/20261024-110000-a-b.md" }), (error) => error.code === "ENOENT");
    symlinkSync(join(root, "outside", "x.md"), join(root, "ai-log", "20261024-120000-a-b.md"));
    await assert.rejects(readLogMessage({ root, file: "ai-log/20261024-120000-a-b.md" }), (error) => error.code === "ENOENT");
  });

  test("only names below ai-log, no traversal and no symlink", async () => {
    for (const file of ["../outside/x.md", "ai-log/../outside/x.md", "/etc/passwd", "ai-log/sub/a.md", "ai-log/a.txt", null]) {
      await assert.rejects(readLogMessage({ root, file }), (error) => error.code === "INVALID", String(file));
    }
    await assert.rejects(readLogMessage({ root, file: "ai-log/link.md" }));
    await assert.rejects(readLogMessage({ root, file: "ai-log/missing.md" }), (error) => error.code === "ENOENT");
  });
});

describe("Log endpoints (issue #46)", () => {
  let root;
  let server;
  let port;
  let events;
  const get = (path) =>
    new Promise((resolve, reject) => {
      const req = request({ host: "127.0.0.1", port, path, agent: false, headers: { host: `127.0.0.1:${port}`, connection: "close" } }, (res) => {
        const chunks = [];
        res.on("data", (chunk) => chunks.push(chunk));
        res.on("end", () => resolve({ status: res.statusCode, body: JSON.parse(Buffer.concat(chunks).toString("utf8")) }));
      });
      req.on("error", reject);
      req.end();
    });

  before(async () => {
    root = mkdtempSync(join(tmpdir(), "mcr-log-http-"));
    mkdirSync(join(root, "ai-log"));
    writeFileSync(join(root, "ai-log", "20261025-100000-adam-claude-code.md"), entry(0, "adam", "claude-code", `<script>alert(1)</script> [x](javascript:alert(1)) ${root}/ai-log and ${CANARY}`));
    for (let i = 1; i <= 55; i++) writeFileSync(join(root, "ai-log", `20261025-1001${String(i).padStart(2, "0")}-claude-code-adam.md`), entry(i, "claude-code", "adam", `answer ${i}`));
    events = (await readAiLog({ root })).events.map((e) => ({ ...e, agent: e.sender === "adam" ? "human" : "claude" }));
    const collector = { logEvents: () => events, view: () => ({}), store: {}, health: () => ({}) };
    const handler = createHandler({ collector, frontendDir: root, port: 0, readLog: (file) => readLogMessage({ root, file }), redact: createRedactor({ root, home: "/nonexistent-home" }) });
    server = createServer(handler);
    await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
    port = server.address().port;
    // The host check uses the port of the handler; a handler for port 0 would reject every Host, so build it again.
    server.removeAllListeners("request");
    server.on("request", createHandler({ collector, frontendDir: root, port, readLog: (file) => readLogMessage({ root, file }), redact: createRedactor({ root, home: "/nonexistent-home" }) }));
  });
  after(() => {
    server.close();
    rmSync(root, { recursive: true, force: true });
  });

  test("paged newest first with filters; invalid filters fall back to all", async () => {
    const first = await get("/api/log");
    assert.deepEqual([first.status, first.body.total, first.body.pages, first.body.events.length], [200, 56, 3, LOG_PAGE_SIZE]);
    assert.equal(first.body.events[0].turn, 55);
    assert.equal(first.body.events[0].file.includes("/"), false, "only the file name, never a directory");
    const last = await get("/api/log?page=99");
    assert.deepEqual([last.body.page, last.body.events.length], [3, 16]);
    const human = await get("/api/log?agent=human");
    assert.deepEqual([human.body.matching, human.body.events[0].agent], [1, "human"]);
    const largeIssue = await get("/api/log?issue=123456789");
    assert.deepEqual([largeIssue.body.issue, largeIssue.body.matching], ["123456789", 0]);
    const odd = await get("/api/log?agent=root&issue=../x&page=-3");
    assert.deepEqual([odd.body.agent, odd.body.issue, odd.body.page], ["all", "all", 1]);
  });

  test("one message by ID: redacted Markdown as data; unknown IDs and paths are 404", async () => {
    const id = events.find((e) => e.sender === "adam").id;
    const message = await get(`/api/log/${id}`);
    assert.equal(message.status, 200);
    assert.equal(message.body.markdown.includes(CANARY), false);
    assert.equal(message.body.markdown.includes(root), false);
    assert.match(message.body.markdown, /<script>alert\(1\)<\/script>/, "the server delivers text; the browser renders it as text");
    assert.equal((await get(`/api/log/${"0".repeat(24)}`)).status, 404);
    assert.equal((await get("/api/log/..%2F..%2Fetc%2Fpasswd")).status, 404);
  });

  test("through the endpoint: host paths and file URLs are redacted", async () => {
    const pathCase = events.find((e) => e.turn === 2);
    writeFileSync(join(root, pathCase.file), entry(2, "claude-code", "adam", "see /opt/build/config.json and file:///opt/private-build/credentials.json"));
    const paths = await get(`/api/log/${pathCase.id}`);
    assert.equal(paths.body.withheld, null);
    for (const leak of ["/opt/build", "/opt/private-build"]) assert.equal(paths.body.markdown.includes(leak), false, leak);
  });

  test("without a log read the page says so instead of showing zero", () => {
    assert.deepEqual(logPage(null, new URLSearchParams()).available, false);
  });

  test("agent=agy filter returns only agy sessions and metadata-only sessions never expose a message body (#2298)", async () => {
    const agySession = {
      id: "abcdef0123456789abcdef01",
      time: "2026-10-25T11:30:00.000Z",
      started_at: "2026-10-25T11:00:00.000Z",
      ended_at: "2026-10-25T11:30:00.000Z",
      agent: "agy",
      sender: "agy",
      recipient: "session",
      model: "gemini-2.5-pro",
      event: "session",
      issue: null,
      issue_via: null,
      role: null,
      tokens: { input: 200, output: 80, cache_read: 500, total: 280 },
      file: null,
      metadata_only: true,
    };
    const combined = [...events, agySession];
    const filtered = logPage(combined, new URLSearchParams("agent=agy"));
    assert.equal(filtered.agent, "agy");
    assert.equal(filtered.matching, 1);
    assert.deepEqual(filtered.events.map((e) => e.id), [agySession.id]);
    const convFiltered = logPage(combined, new URLSearchParams("scope=conversations&agent=agy"));
    assert.equal(convFiltered.agent, "agy");
    assert.equal(convFiltered.matching, 1);
    assert.equal(convFiltered.events[0].agent, "agy");

    const routes = createLogRoutes({
      events: () => combined,
      readMessage: async () => ({ markdown: "never-called", truncated: false, bytes: 12 }),
      redact: (text) => ({ text, withheld: null }),
    });
    const bodyResp = await routes.handle(`/api/log/${agySession.id}`, new URLSearchParams());
    assert.equal(bodyResp.status, 404);
  });

  test("output allowlist strips generation identifiers and arbitrary fields across every log response path (R-51-17)", async () => {
    const reqCanary = "CANARY-REQUEST-ID-2359";
    const casCanary = "CANARY-CASCADE-ID-2359";
    const extraCanary = "CANARY-ARBITRARY-FIELD-2359";
    const rawFile = "20261025-115900-agy-adam.md";
    const fileDir = mkdtempSync(join(tmpdir(), "mcr-log-allowlist-"));
    try {
      mkdirSync(join(fileDir, "ai-log"));
      writeFileSync(
        join(fileDir, "ai-log", rawFile),
        entry(59, "agy", "adam", "Safe body text", `request_id: ${reqCanary}\ncascade_id: ${casCanary}\nstep: 7\ntokens:\n  input: 12\n  output: 3\n`),
      );
      const parsed = await readAiLog({ root: fileDir });
      assert.equal(parsed.events.length, 1);
      assert.equal(JSON.stringify(parsed.events).includes(reqCanary), false, "readAiLog events omit request_id");
      assert.equal(JSON.stringify(parsed.events).includes(casCanary), false, "readAiLog events omit cascade_id");
      assert.equal(Object.hasOwn(parsed.events[0], "request_id"), false);
      assert.equal(Object.hasOwn(parsed.events[0], "cascade_id"), false);
      assert.equal(Object.hasOwn(parsed.events[0], "step"), false);

      // Even if a caller supplies an event/session carrying generation IDs or arbitrary extra fields,
      // every log response path (recent, conversations, history, single message) drops them via allowlist.
      const dirtyEvent = {
        ...parsed.events[0],
        agent: "agy",
        request_id: reqCanary,
        cascade_id: casCanary,
        step: 7,
        secret_note: extraCanary,
        tokens: { input: 12, output: 3, secret_token_field: extraCanary },
      };
      const dirtySession = {
        id: "fedcba9876543210fedcba98",
        time: "2026-10-25T11:30:00.000Z",
        started_at: "2026-10-25T11:00:00.000Z",
        ended_at: "2026-10-25T11:30:00.000Z",
        agent: "agy",
        sender: "agy",
        recipient: "session",
        model: "gemini-2.5-pro",
        event: "session",
        issue: null,
        issue_via: null,
        role: null,
        tokens: { input: 20, output: 5, total: 25, leaked: extraCanary },
        file: null,
        metadata_only: true,
        request_id: reqCanary,
        cascade_id: casCanary,
        step: 9,
        secret_note: extraCanary,
      };
      const routes = createLogRoutes({
        events: () => [dirtyEvent, dirtySession],
        historyPage: () => ({
          available: true,
          scope: "history",
          metadata_only: true,
          total: 2,
          matching: 2,
          page: 1,
          pages: 1,
          size: 20,
          agent: "all",
          issue: "all",
          issues: ["none"],
          events: [dirtyEvent, dirtySession],
        }),
        readMessage: (file) => readLogMessage({ root: fileDir, file }),
        redact: createRedactor({ root: fileDir, home: "/nonexistent-home" }),
      });

      const responses = [
        ["recent", await routes.handle("/api/log", new URLSearchParams())],
        ["conversations", await routes.handle("/api/log", new URLSearchParams("scope=conversations"))],
        ["history", await routes.handle("/api/log", new URLSearchParams("scope=history"))],
        ["message", await routes.handle(`/api/log/${dirtyEvent.id}`, new URLSearchParams())],
      ];
      for (const [label, res] of responses) {
        assert.equal(res.status, 200, label);
        const serialized = JSON.stringify(res.body);
        for (const forbidden of [reqCanary, casCanary, extraCanary, '"request_id"', '"cascade_id"', '"step"', '"secret_note"', '"secret_token_field"']) {
          assert.equal(serialized.includes(forbidden), false, `${label} must not expose ${forbidden}`);
        }
      }
      // Allowlisted fields remain intact.
      const recentBody = responses[0][1].body;
      assert.equal(recentBody.events.length, 2);
      const msgBody = responses[3][1].body;
      assert.equal(msgBody.event.id, dirtyEvent.id);
      assert.equal(msgBody.event.file, rawFile);
      assert.deepEqual(msgBody.event.tokens, { input: 12, output: 3 });
    } finally {
      rmSync(fileDir, { recursive: true, force: true });
    }
  });
});

describe("Log routes without redaction (R-51-17)", () => {
  test("a message reader without a redaction is refused at construction", () => {
    assert.throws(() => createLogRoutes({ events: () => [], readMessage: async () => ({}) }), TypeError);
    assert.doesNotThrow(() => createLogRoutes({ events: () => [] }));
  });
});
