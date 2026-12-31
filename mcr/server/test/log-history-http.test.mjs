// Archive browsing is bounded metadata-only SQL; it never widens the live log/body routes.
import { after, before, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, request } from "node:http";
import { DatabaseSync } from "node:sqlite";
import { createHash } from "node:crypto";
import { LOG_HISTORY_SCHEMA } from "../log-history-schema.mjs";
import { LogHistoryStore } from "../log-history-store.mjs";
import { createHandler, guarded } from "../http.mjs";

let db, store, server, origin;
let bodyReads = 0;
const bodyCanary = "ARCHIVE-HTTP-BODY-CANARY-781-82ef";
const key = (n) => createHash("sha256").update(String(n)).digest("hex").slice(0, 24);

before(async () => {
  db = new DatabaseSync(":memory:"); db.exec(LOG_HISTORY_SCHEMA);
  store = new LogHistoryStore({ db }); store.begin("http-fixture", 260);
  const rows = Array.from({ length: 260 }, (_, n) => ({ name: `file-${n}.md`, fingerprint: String(n), parsed: {
    kind: "event", legacy: false, event: { id: key(n), time: new Date(Date.UTC(2026, 9, 24, 10, 0, n)).toISOString(),
      sender: n % 2 ? "codex" : "adam", recipient: n % 2 ? "adam" : "codex", model: "fixture-model",
      event: n % 2 ? "answer" : "prompt", issue: n === 0 ? null : n, tokens: n % 2 ? { total: 10 } : null,
      body: bodyCanary, prompt: bodyCanary, password: bodyCanary },
  } }));
  store.applyBatch(rows, { cursor: 260, complete: true });
  const collector = { logEvents: () => [], logHistoryPage: (params) => store.page(params), view: () => ({}), store: {}, health: () => ({}) };
  server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port; origin = `http://127.0.0.1:${port}`;
  server.on("request", guarded(createHandler({ collector, port, frontendDir: "/nonexistent-preview-root",
    readLog: async () => { bodyReads++; return { markdown: bodyCanary }; }, redact: (text) => ({ text }) })));
});
after(async () => { server?.closeAllConnections(); if (server) await new Promise((resolve) => server.close(resolve)); db?.close(); });

test("historical pages read old dated rows from SQL with a hard page size and bounded issue options", async () => {
  const page = await (await fetch(`${origin}/api/log?scope=history`)).json();
  assert.equal(page.total, 260); assert.equal(page.events.length, 20); assert.equal(page.pages, 13);
  assert.equal(page.events[0].id, key(259)); assert.equal(page.scope, "history");
  assert.equal(page.metadata_only, true); assert.equal(page.coverage.first_day, "2026-10-24");
  assert.equal(page.issues.length, 200); assert.equal(page.issue_options_truncated, true);
  assert.ok(Buffer.byteLength(JSON.stringify(page)) < 65536);
  assert.ok(page.events.every((event) => event.metadata_only && event.file === null));
  const last = await (await fetch(`${origin}/api/log?scope=history&page=999999999999999999`)).json();
  const largest = await (await fetch(`${origin}/api/log?scope=history&size=100`)).json();
  assert.equal(largest.events.length, 100);
  const custom = await (await fetch(`${origin}/api/log?scope=history&size=7&page=2`)).json();
  assert.equal(custom.page, 2); assert.equal(custom.events.length, 7); assert.equal(custom.size, 7);
  assert.equal(last.page, 13); assert.equal(last.events.length, 20); assert.equal(last.events.at(-1).id, key(0));
});

test("filters are bound values, unknown issue attribution is preserved and invalid input never becomes SQL", async () => {
  const human = await (await fetch(`${origin}/api/log?scope=history&agent=human&issue=none`)).json();
  assert.equal(human.matching, 1); assert.equal(human.events[0].issue, null); assert.equal(human.events[0].issue_via, null);
  const known = await (await fetch(`${origin}/api/log?scope=history&issue=3`)).json();
  assert.equal(known.matching, 1); assert.equal(known.events[0].issue, 3);
  const invalid = await (await fetch(`${origin}/api/log?scope=history&issue=1%20OR%201=1&agent=invalid&page=-1`)).json();
  assert.equal(invalid.issue, "all"); assert.equal(invalid.agent, "all"); assert.equal(invalid.page, 1);
});

test("archive requests never read bodies or expose arbitrary source fields; recent/body route remains unchanged", async () => {
  const history = await (await fetch(`${origin}/api/log?scope=history`)).text();
  assert.equal(history.includes(bodyCanary), false);
  assert.equal(history.includes('"password"'), false);
  const recent = await (await fetch(`${origin}/api/log`)).json();
  assert.equal(recent.total, 0, "backfill never floods the bounded recent route");
  assert.equal((await fetch(`${origin}/api/log/${key(2)}`)).status, 404);
  assert.equal(bodyReads, 0);
  const rejected = await new Promise((resolve, reject) => {
    const req = request(`${origin}/api/log?scope=history`, { headers: { Host: "unknown.invalid" } }, (res) => { res.resume(); resolve(res.statusCode); });
    req.on("error", reject); req.end();
  });
  assert.equal(rejected, 421);
  assert.ok(!db.serialize().includes(Buffer.from(bodyCanary)));
});

test("skip dispositions count each failed/duplicate/superseded filename once", () => {
  const earlier = { kind: "event", legacy: false, event: { id: key("earlier"), time: "2026-10-24T12:00:00Z", sender: "codex", recipient: "adam", event: "answer", tokens: { total: 10 } } };
  const replacement = { ...earlier, supersedes: earlier.event.id, event: { ...earlier.event, id: key("replacement") } };
  store.applyBatch([{ name: "old.md", fingerprint: "old", parsed: earlier }, { name: "alias.md", fingerprint: "alias", parsed: earlier }, { name: "new.md", fingerprint: "new", parsed: replacement }]);
  store.applyBatch([{ name: "alias.md", fingerprint: "gone", parsed: { kind: "skip", reason: "unreadable" } }]);
  const report = store.report();
  assert.deepEqual(report.skip_reasons, { superseded_metadata: 1, unreadable: 1 });
  assert.equal(report.skipped_files, 2); assert.equal(report.retained_files, 1);
  assert.equal(report.events, 261);
});

test("history scope accepts agent=agy and returns only agy entries without falling back to all (#2298)", async () => {
  const agyEvent = {
    kind: "event",
    legacy: false,
    event: {
      id: key("agy-http-1"),
      time: "2026-10-25T12:00:00Z",
      sender: "agy",
      recipient: "adam",
      model: "gemini-2.5-pro",
      event: "answer",
      issue: null,
      tokens: { input: 50, output: 20 },
      body: bodyCanary,
    },
  };
  store.applyBatch([{ name: "agy-http.md", fingerprint: "agy-fp", parsed: agyEvent }]);
  const res = await (await fetch(`${origin}/api/log?scope=history&agent=agy`)).json();
  assert.equal(res.agent, "agy");
  assert.equal(res.matching, 1);
  assert.equal(res.events.length, 1);
  assert.equal(res.events[0].agent, "agy");
  assert.equal(res.events[0].id, key("agy-http-1"));
  assert.equal(JSON.stringify(res).includes(bodyCanary), false);
});
