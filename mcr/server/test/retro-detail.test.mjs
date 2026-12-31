import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, mkdirSync, writeFileSync, symlinkSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { createServer, request } from "node:http";
import { readRetrospective } from "../retro-reader.mjs";
import { createHandler, guarded } from "../http.mjs";
import { createStoragePolicy } from "../storage-secrets.mjs";
import { createObservedRedactor } from "../redact.mjs";

test("retrospective reads are fixed-name, bounded, no-follow and preserve the project files", async t => {
  const root = mkdtempSync(join(tmpdir(), "mcr-retro-read-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, "docs/retro"), { recursive: true });
  const text = "# Retrospective\n\nActual content and references.\n";
  writeFileSync(join(root, "docs/retro/642.md"), text);
  assert.deepEqual(await readRetrospective(root, 642), { markdown: text, truncated: false });
  assert.equal(await readRetrospective(root, 999), null);
  writeFileSync(join(root, ".env"), "SYNTHETIC-PRIVATE-FILE");
  symlinkSync(join(root, ".env"), join(root, "docs/retro/643.md"));
  await assert.rejects(readRetrospective(root, 643));
  await assert.rejects(readRetrospective(root, -1));
  const oversized = "complete line\n".repeat(12000);
  writeFileSync(join(root, "docs/retro/644.md"), oversized);
  const result = await readRetrospective(root, 644);
  assert.equal(result.truncated, true);
  assert(Buffer.byteLength(result.markdown) <= 128 * 1024);
  assert(!result.markdown.includes("SYNTHETIC-PRIVATE-FILE"));
});

test("retrospective HTTP looks up collected IDs and applies redaction before returning text", async t => {
  let handler, reads = 0;
  const root = mkdtempSync(join(tmpdir(), "mcr-retro-http-"));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const known = ["SYNTHETIC-RETRO-CONFIGURED-READ", "SYNTHETIC-RETRO-CONFIGURED-WORK"];
  const redact = createObservedRedactor({ root, home: join(root, "home") });
  const markdown = `<script>literal</script>\nPreserve ordinary project prose.\npassword="SYNTHETIC-RETRO-PASSWORD"\ntoken="SYNTHETIC-RETRO-TOKEN"\nConfigured values: ${known.join(" and ")}\nSource: ${root}/docs/retro/642.md`;
  const server = createServer((req, res) => handler(req, res));
  await new Promise(resolve => server.listen(0, "127.0.0.1", resolve));
  const port = server.address().port;
  t.after(async () => { server.closeAllConnections(); await new Promise(resolve => server.close(resolve)); });
  const collector = { store: { current: { objects: { retro: { retros: [{ issue: 642, file: "docs/retro/642.md" }] } } } } };
  handler = guarded(createHandler({ collector, port, frontendDir: tmpdir(), readRetro: async number => {
    reads++; assert.equal(number, 642); return { markdown, truncated: false };
  }, sanitizeRetro: createStoragePolicy({ secrets: known }), redact }));
  const get = (path, host = `127.0.0.1:${port}`) => new Promise((resolve, reject) => {
    const req = request({ hostname: "127.0.0.1", port, path, headers: { Host: host } }, res => {
      let body = ""; res.on("data", chunk => body += chunk); res.on("end", () => resolve({ status: res.statusCode, body }));
    }); req.on("error", reject); req.end();
  });
  const ok = await get("/api/details/retros/642");
  assert.equal(ok.status, 200);
  assert.match(ok.body, /\[REDACTED\]/);
  assert.doesNotMatch(ok.body, /SYNTHETIC-RETRO-(PASSWORD|TOKEN|CONFIGURED-READ|CONFIGURED-WORK)/);
  assert.match(ok.body, /Preserve ordinary project prose/);
  assert(!ok.body.includes(root));
  assert.match(ok.body, /642.md/);
  assert.match(ok.body, /<script>literal/);
  assert.equal((await get("/api/details/retros/999")).status, 404);
  assert.equal((await get("/api/details/retros/642?q=path")).status, 400);
  assert.equal((await get("/api/details/retros/642", `unknown.test:${port}`)).status, 421);
  assert.equal(reads, 1);
  assert.throws(() => createHandler({ collector, port, frontendDir: tmpdir(), readRetro: async () => null }), /needs redaction/);
  assert.throws(() => createHandler({ collector, port, frontendDir: tmpdir(), readRetro: async () => null, redact }), /credential masking/);
  handler = guarded(createHandler({ collector, port, frontendDir: tmpdir(), readRetro: async () => ({ markdown, truncated: false }), redact,
    sanitizeRetro: () => { throw new Error("Synthetic policy refusal"); } }));
  const refused = await get("/api/details/retros/642");
  assert.equal(refused.status, 422);
  assert.doesNotMatch(refused.body, /SYNTHETIC-RETRO|Synthetic policy refusal|literal|Preserve ordinary/);
});
