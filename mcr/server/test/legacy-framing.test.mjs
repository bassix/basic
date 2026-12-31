import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { SnapshotStore } from "../store.mjs";

for (const newline of ["\n", "\r\n"]) {
  for (const trailing of [false, true]) {
    test(`legacy JSONL isolates malformed credentials (${JSON.stringify(newline)}, trailing=${trailing})`, () => {
      const dir = mkdtempSync(join(tmpdir(), "mcr-legacy-framing-"));
      const intact = '{ "id": "intact-event", "title": "Public evidence", "kind": "log" }';
      const secret = "synthetic-framing-password-643";
      const labelled = JSON.stringify({ id: "masked-event", title: `password=${secret}`, kind: "log" });
      const original = ["{malformed password=", intact, labelled].join(newline) + (trailing ? newline : "");
      writeFileSync(join(dir, "events.jsonl"), original);
      const store = new SnapshotStore(dir);
      try {
        store.load();
        const folder = readdirSync(dir).find((name) => name.startsWith("legacy-backup-"));
        const saved = readFileSync(join(dir, folder, "events.jsonl"), "utf8");
        const lines = saved.split(newline);
        assert.equal(lines[1], JSON.stringify(JSON.parse(intact)), "an adjacent valid record survives canonical masking intact");
        assert.equal(saved.endsWith(newline), trailing);
        assert.equal(saved.includes(secret), false);
        assert.match(JSON.parse(lines[2]).title, /REDACTED/);
        assert.deepEqual(store.events.map(({ id }) => id), ["intact-event", "masked-event"]);
        assert.equal(readFileSync(join(dir, "events.jsonl"), "utf8"), original);
        store.close();
        store.load();
        assert.deepEqual(store.events.map(({ id }) => id), ["intact-event", "masked-event"]);
      } finally { store.close(); rmSync(dir, { recursive: true, force: true }); }
    });
  }
}
