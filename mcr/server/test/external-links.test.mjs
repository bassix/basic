// Reads the source line by line, so attributes set further away than five lines are not seen.
import { describe, test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const SCRIPTS_DIR = fileURLToPath(new URL("../../frontend/scripts", import.meta.url));

describe("external links under mcr/frontend/scripts", () => {
  test("every anchor sets download, externalLinkAttrs, or _blank with noopener", () => {
    const missing = [];
    let checked = 0;
    for (const file of readdirSync(SCRIPTS_DIR, { recursive: true })) {
      if (!file.endsWith(".js")) continue;
      const lines = readFileSync(join(SCRIPTS_DIR, file), "utf8").split(/\r?\n/);
      for (let i = 0; i < lines.length; i += 1) {
        if (!lines[i].includes('el("a"') && !lines[i].includes('createElement("a")')) continue;
        checked += 1;
        const text = lines.slice(i, i + 6).join("\n");
        const ok = text.includes("download:")
          || text.includes("externalLinkAttrs(")
          || (text.includes("_blank") && text.includes("noopener"));
        if (!ok) missing.push(`${file}:${i + 1}`);
      }
    }
    assert.deepEqual(missing, []);
    assert.ok(checked >= 8, `expected at least 8 anchors, checked ${checked}`);
  });

  test("externalLinkAttrs sets _blank and noopener", () => {
    const lines = readFileSync(join(SCRIPTS_DIR, "views/services.js"), "utf8").split(/\r?\n/);
    const start = lines.findIndex((line) => line.includes("function externalLinkAttrs("));
    const end = start >= 0 ? lines.indexOf("}", start) : -1;
    const line = end > start ? lines.slice(start + 1, end).find((entry) => entry.includes("return {")) : "";
    assert.ok(line?.includes("_blank") && line.includes("noopener"), "externalLinkAttrs must return _blank and noopener");
  });
});
