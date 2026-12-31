import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { storageJail } from "../database.mjs";
import { assertSafeEvidenceBytes } from "../evidence-audit.mjs";

test("raw credential scanning preserves overlap across chunk boundaries", () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-evidence-bytes-"));
  const jail = storageJail(dir), value = "synthetic-byte-boundary-canary-643";
  try {
    jail.writeNew("fixture.db", Buffer.concat([Buffer.alloc(65532, 0), Buffer.from(value), Buffer.alloc(20)]));
    assert.throws(() => assertSafeEvidenceBytes(jail, "fixture.db", [value]), { code: "EVIDENCE_UNSAFE" });
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("raw scanning uses shared token formats and accepts their masked replacements", () => {
  const dir = mkdtempSync(join(tmpdir(), "mcr-evidence-formats-"));
  const jail = storageJail(dir), value = "ghp_" + "a".repeat(30);
  try {
    jail.writeNew("fixture.db", Buffer.concat([Buffer.alloc(65532, 0), Buffer.from(value), Buffer.alloc(20)]));
    assert.throws(() => assertSafeEvidenceBytes(jail, "fixture.db"), { code: "EVIDENCE_UNSAFE" });
    jail.writeNew("safe.db", Buffer.from('https://user:[REDACTED]@example.invalid\0[REDACTED PRIVATE KEY]\0[REDACTED]'));
    assert.doesNotThrow(() => assertSafeEvidenceBytes(jail, "safe.db"));
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
