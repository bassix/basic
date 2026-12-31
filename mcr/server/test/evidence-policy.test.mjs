import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";
import { Collector } from "../collector.mjs";
import { backupDatabase } from "../db-tool.mjs";
import { createStoragePolicy } from "../storage-secrets.mjs";

const canaryValue = "evidence-canary-643-round2";
const scan = (path) => assert.equal(readFileSync(path).includes(Buffer.from(canaryValue)), false, "configured credential must not be persisted");

test("configured evidence policy covers collection, SQLite, restart, snapshots and a consistent backup", async () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-evidence-policy-"));
  const store = new SnapshotStore(dir, { secrets: [canaryValue] });
  let collector;
  try {
    store.load();
    collector = new Collector({ store, intervalS: 30, adapters: [{ id: "git", run: async () => ({ data: { head: "a".repeat(40), branch: `feature/${canaryValue}`, changed_tracked: 0, untracked: 0 } }) }] });
    await collector.runCycle("start");
    assert.equal(JSON.stringify(collector.states.get("git").data).includes(canaryValue), false);
    assert.equal(JSON.stringify(collector.view()).includes(canaryValue), false);
    store.addEvents([{ id: "event:643:policy", kind: "log", title: `Output ${canaryValue}` }]);
    store.saveSources({ extra: { data: { records: [{ id: 643, title: `Record ${canaryValue}` }] } } });
    store.publish({ content: { sources: [], note: canaryValue, summary: { marker: canaryValue } }, contentHash: "second-policy-proof", publishedAt: new Date().toISOString() });
    store.refresh();
    assert.equal(JSON.stringify(store.eventsAfter(null, 50)).includes(canaryValue), false);
    assert.equal(JSON.stringify(store.restoredSources).includes(canaryValue), false);
    assert.equal(JSON.stringify(store.history).includes(canaryValue), false);
    for (const table of ["snapshots", "events", "source_states", "source_records"]) {
      for (const row of store.db.prepare(`SELECT payload FROM ${table}`).all()) assert.equal(row.payload.includes(canaryValue), false);
    }
    const saved = await backupDatabase(dir, "evidence-backup.db", { secrets: [canaryValue] });
    for (const name of ["mcr.db", "mcr.db-wal", "mcr.db-shm", saved.file]) if (readdirSync(dir).includes(name)) scan(join(dir, name));
    await collector.stop(); store.close();
    store.load();
    assert.equal(JSON.stringify(store.current).includes(canaryValue), false);
    assert.equal(JSON.stringify(store.restoredSources).includes(canaryValue), false);
  } finally { await collector?.stop(); store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("legacy evidence backup uses the configured policy and retains untouched originals", () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-evidence-legacy-"));
  const raw = JSON.stringify({ git: { data: { branch: canaryValue, public: "retained" } } });
  writeFileSync(join(dir, "sources.json"), raw);
  const store = new SnapshotStore(dir, { secrets: [canaryValue] });
  try {
    store.load();
    const backup = readdirSync(dir).find((name) => name.startsWith("legacy-backup-"));
    assert.ok(backup);
    scan(join(dir, backup, "sources.json"));
    assert.equal(JSON.parse(readFileSync(join(dir, backup, "sources.json"), "utf8")).git.data.public, "retained");
    assert.equal(readFileSync(join(dir, "sources.json"), "utf8"), raw);
    assert.equal(JSON.stringify(store.restoredSources).includes(canaryValue), false);
  } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
});

test("embedded JSON collisions fail before text is rewritten and public siblings survive otherwise", () => {
  const safe = createStoragePolicy({ secrets: [canaryValue] });
  for (const raw of [
    `prefix {"private-${canaryValue}":"private entry","[REDACTED]":"public entry"} suffix`,
    `prefix [{"[REDACTED]":"public entry","private-${canaryValue}":"private entry"}] suffix`,
    `broken { prefix {"private-${canaryValue}":"private entry","[REDACTED]":"public entry"} suffix`,
    `prefix ${JSON.stringify(JSON.stringify({ [`private-${canaryValue}`]: "private entry", "[REDACTED]": "public entry" }))} suffix`,
    JSON.stringify(`prefix ${JSON.stringify({ [`private-${canaryValue}`]: "private entry", "[REDACTED]": "public entry" })} suffix`),
  ]) assert.throws(() => safe(raw), { code: "CREDENTIAL_KEY_COLLISION" });
  const output = safe(`prefix {"public":"kept","private-${canaryValue}":{"value":"private"}} suffix`);
  const object = JSON.parse(output.slice(output.indexOf("{"), output.lastIndexOf("}") + 1));
  assert.equal(object.public, "kept");
  assert.equal(object["[REDACTED]"], "[REDACTED]");
  assert.equal(output.includes(canaryValue), false);
});

test("common prefixed canaryValue labels retain the previous masking contract", () => {
  const safe = createStoragePolicy();
  for (const name of ["clientSecret", "dbPassword", "apiToken", "accessToken", "service_api_key"]) {
    assert.equal(safe({ [name]: canaryValue })[name], "[REDACTED]");
    assert.equal(safe(`${name}=${canaryValue}`).includes(canaryValue), false);
  }
});
