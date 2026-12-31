// Structure check of the MCR click dummy without a browser and without extra packages; browser checks complement it.
// Port of tools/check_design.py of an earlier prototype with the same rules.
// Run from the repository root: node mcr/tools/check-design.mjs [frontend-directory]   (exit 1 on findings)
// Without an argument mcr/frontend/ is checked; the negative tests in check-design.test.mjs use the argument.
import { readdirSync, readFileSync, statSync } from "node:fs";
import { basename, dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(process.argv[2] ?? join(dirname(fileURLToPath(import.meta.url)), "..", "frontend"));
const styles = join(root, "styles");
const errors = [];

function check(condition, message) {
  if (!condition) errors.push(message);
}

function isFile(path) {
  return statSync(path, { throwIfNoEntry: false })?.isFile() ?? false;
}

const htmlEntries = readdirSync(root).filter((name) => name.endsWith(".html"));
check(htmlEntries.length === 1 && htmlEntries[0] === "index.html", "Exactly one HTML entry point: index.html");

const cssFiles = readdirSync(styles, { recursive: true }).filter((name) => name.endsWith(".css"));
for (const name of cssFiles) {
  const file = join(styles, name);
  const label = relative(root, file);
  const text = readFileSync(file, "utf8");
  if (basename(name) !== "themes.css") {
    check(!/#[\da-fA-F]{3,8}\b|\b(?:rgb|hsl)a?\(/.test(text), `${label}: Color value outside the themes`);
    check(!/--color-[\w-]+\s*:/.test(text), `${label}: Component overrides a theme role`);
  }
  check(!/#[A-Za-z][\w-]*\s*(?:[.{:]|\s+[.\w])/.test(text), `${label}: ID selector`);
  for (const [, target] of text.matchAll(/@import url\("([^"]+)"\)/g)) {
    check(isFile(join(dirname(file), target)), `${label}: Import ${target} is missing or not a file`);
  }
}

const themes = readFileSync(join(styles, "foundation", "themes.css"), "utf8");
const palettes = [...themes.matchAll(/\[data-theme="(?:dark|light)"\]\s*\{([^}]+)\}/g)].map((match) => match[1]);
check(palettes.length === 2, "Both theme definitions (light, dark) are required");
if (palettes.length === 2) {
  const [first, second] = palettes.map((block) => new Set([...block.matchAll(/(--color-[\w-]+)\s*:/g)].map((m) => m[1])));
  const identical = first.size === second.size && [...first].every((role) => second.has(role));
  check(identical, "Light and dark must define the same color roles");
}

check(readFileSync(join(root, "index.html"), "utf8").includes("styles/index.css"), "The shell must include styles/index.css");
check(
  !readFileSync(join(root, "scripts", "app.js"), "utf8").includes('getElementById("theme").hidden'),
  "Routing must not hide the global theme switch",
);

if (errors.length > 0) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log("MCR design structure: all checks passed");
