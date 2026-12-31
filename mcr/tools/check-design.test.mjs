// Tests for check-design.mjs: the unchanged state is green, every rule reports its violation (review #8, round 1).
// Each case checks a copy of mcr/frontend/ in a temporary directory; the original stays untouched.
// Run from the repository root: node --test mcr/tools/check-design.test.mjs
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { appendFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

const tools = dirname(fileURLToPath(import.meta.url));
const frontend = join(tools, "..", "frontend");
const checker = join(tools, "check-design.mjs");

function checkCopy(mutate) {
  const copy = mkdtempSync(join(tmpdir(), "mcr-check-design-"));
  try {
    cpSync(frontend, copy, { recursive: true });
    mutate?.(copy);
    return spawnSync(process.execPath, [checker, copy], { encoding: "utf8" });
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

function replaceIn(file, search, replacement) {
  const text = readFileSync(file, "utf8");
  assert.ok(text.includes(search), `${file} does not contain "${search}"`);
  writeFileSync(file, text.replace(search, replacement));
}

test("unchanged state is green", () => {
  const result = checkCopy();
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /all checks passed/);
});

const violations = [
  {
    name: "Color value outside the themes",
    mutate: (dir) => appendFileSync(join(dir, "styles/components/panels.css"), "\n.probe { color: #ff0000; }\n"),
    expected: "styles/components/panels.css: Color value outside the themes",
  },
  {
    name: "file name ending in themes.css is not exempt from the color check",
    mutate: (dir) => writeFileSync(join(dir, "styles/patterns/extra-themes.css"), ".probe { color: rgb(0, 0, 0); }\n"),
    expected: "styles/patterns/extra-themes.css: Color value outside the themes",
  },
  {
    name: "Component overrides a theme role",
    mutate: (dir) => appendFileSync(join(dir, "styles/components/panels.css"), "\n.probe { --color-text: inherit; }\n"),
    expected: "styles/components/panels.css: Component overrides a theme role",
  },
  {
    name: "ID selector",
    mutate: (dir) => appendFileSync(join(dir, "styles/components/panels.css"), "\n#probe { display: block; }\n"),
    expected: "styles/components/panels.css: ID selector",
  },
  {
    name: "import of a directory",
    mutate: (dir) => appendFileSync(join(dir, "styles/index.css"), '\n@import url(".");\n'),
    expected: "styles/index.css: Import . is missing or not a file",
  },
  {
    name: "import of a missing file",
    mutate: (dir) => appendFileSync(join(dir, "styles/index.css"), '\n@import url("components/missing.css");\n'),
    expected: "styles/index.css: Import components/missing.css is missing or not a file",
  },
  {
    name: "color role in only one theme",
    mutate: (dir) =>
      replaceIn(join(dir, "styles/foundation/themes.css"), '[data-theme="dark"] {', '[data-theme="dark"] {\n  --color-probe: black;'),
    expected: "Light and dark must define the same color roles",
  },
  {
    name: "second HTML entry point",
    mutate: (dir) => writeFileSync(join(dir, "workbench.mock.html"), "<!doctype html>\n"),
    expected: "Exactly one HTML entry point: index.html",
  },
  {
    name: "shell without a design system entry",
    mutate: (dir) => replaceIn(join(dir, "index.html"), "styles/index.css", "styles/other.css"),
    expected: "The shell must include styles/index.css",
  },
  {
    name: "routing hides the theme switch",
    mutate: (dir) => appendFileSync(join(dir, "scripts/app.js"), '\ndocument.getElementById("theme").hidden = true;\n'),
    expected: "Routing must not hide the global theme switch",
  },
];

for (const { name, mutate, expected } of violations) {
  test(name, () => {
    const result = checkCopy(mutate);
    assert.equal(result.status, 1, result.stdout);
    assert.ok(result.stderr.includes(expected), `expected "${expected}", got:\n${result.stderr}`);
  });
}
