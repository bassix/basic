import assert from "node:assert/strict";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, symlinkSync, unlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { test } from "node:test";
import { createObservedRedactor } from "../redact.mjs";

test("an absent observed checkout does not prevent redaction or create directories", () => {
  const base = mkdtempSync(join(tmpdir(), "mcr-observed-redact-"));
  try {
    const root = join(base, "absent");
    const redact = createObservedRedactor({ root, home: "/home/example" });
    assert.deepEqual(redact(`${root}/private.txt /home/example/file.txt`), { text: "<project>/private.txt ~/file.txt", withheld: null });
    assert.equal(redact(`Authorization: Bearer ${"a".repeat(30)}`).text.includes("a".repeat(30)), false);
    assert.equal(existsSync(root), false);
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("canonical path redaction follows a checkout that appears or is replaced after startup", () => {
  const base = mkdtempSync(join(tmpdir(), "mcr-observed-redact-"));
  try {
    const root = join(base, "observed");
    const first = join(base, "first");
    const next = join(base, "next");
    symlinkSync(first, root);
    const redact = createObservedRedactor({ root });
    assert.equal(redact(`${root}/before.txt`).text, "<project>/before.txt");
    mkdirSync(first);
    const firstCanonical = realpathSync(first);
    assert.equal(redact(`${firstCanonical}/private.txt`).text, "<project>/private.txt");
    rmSync(first, { recursive: true });
    assert.equal(redact(`${firstCanonical}/private.txt`).text, "<project>/private.txt");
    mkdirSync(next);
    unlinkSync(root);
    symlinkSync(next, root);
    assert.equal(redact(`${realpathSync(next)}/private.txt`).text, "<project>/private.txt");
  } finally {
    rmSync(base, { recursive: true, force: true });
  }
});

test("observed-root redaction retains the fail-closed size and time budgets", () => {
  const redact = createObservedRedactor({ root: "/nonexistent-mcr-source" });
  assert.equal(redact("x".repeat(256 * 1024 + 1)).text, "");
  assert.match(redact("x".repeat(256 * 1024 + 1)).withheld, /budget/);
  let now = 0;
  assert.match(redact("text", { clock: () => (now += 101) }).withheld, /budget/);
});
