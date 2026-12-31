import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createStoragePolicy } from "../storage-secrets.mjs";
import { SnapshotStore } from "../store.mjs";
import { createTaskRunner } from "../workbench/tasks.mjs";

const publicEntries = {
  "[1, 2]": "keep spaced key", "[1,2]": "keep distinct key",
  '{ "public": 1.0 }': "keep object-shaped key", "[1e+2]": "keep exponent spelling",
  '["\\u0061"]': "keep escaped content", '["a"]': "keep separate decoded-looking key",
};

test("canonicalization preserves public JSON-looking property names and their distinct entries", () => {
  const sanitize = createStoragePolicy();
  assert.deepEqual(sanitize(publicEntries), publicEntries);
  assert.deepEqual(JSON.parse(sanitize(JSON.stringify(publicEntries))), publicEntries);
  assert.deepEqual(JSON.parse(sanitize('{"\\u005b1, 2\\u005d":1e+2}')), { "[1, 2]": 100 });
  for (const [key, value] of Object.entries(publicEntries)) {
    const prose = `${JSON.stringify(key)}: ${JSON.stringify(value)}`;
    assert.equal(sanitize(prose), prose);
  }
  assert.throws(() => sanitize('{"public":1,"public":2}'), { code: "CREDENTIAL_KEY_COLLISION" });
  assert.deepEqual(sanitize({ 'password=synthetic-private-name-643': "private entry", public: "keep" }), { "[REDACTED]": "[REDACTED]", public: "keep" });
});

test("task forwarding and persistence retain every public JSON-looking property", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-public-json-keys-"));
  const store = new SnapshotStore(dir), calls = [];
  let runner;
  try {
    store.load();
    runner = createTaskRunner({
      store, root: "/repo", issueState: async () => "open",
      worktrees: { create: async () => {}, changedFiles: async () => [], lines: async () => ({ product: 0, tests: 0, docs: 0 }) },
      startProcess: (spec) => { calls.push(spec.input); return { done: Promise.resolve({ code: 0, reason: null, output: "Public result" }), cancel() {}, output: () => "Public result" }; },
      redact: (text) => ({ text }), makeId: () => "pub643a1",
    });
    const prompt = JSON.stringify(publicEntries);
    await runner.start({ issue: 643, title: "Preserve public entries", prompt, agent: "codex" });
    await runner.idle();
    assert.equal(calls.length, 1);
    assert.ok(calls[0].includes(prompt));
    assert.deepEqual(JSON.parse(store.tasks.get("pub643a1").prompt), publicEntries);
    assert.deepEqual(JSON.parse(runner.get("pub643a1").prompt), publicEntries);
  } finally { await runner?.shutdown(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});
