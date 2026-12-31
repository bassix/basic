// Hermetic default entry for MCR fixtures. Runtime configuration is deliberately unchanged.
import { spawn } from "node:child_process";
import { mkdtempSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

export function fixtureEnvironment(root, parent = process.env) {
  return {
    PATH: parent.PATH || "/usr/bin:/bin", LANG: "C", LC_ALL: "C", TZ: "Europe/Berlin",
    HOME: join(root, "home"), TMPDIR: join(root, "tmp"), MCR_PROJECT_ROOT: join(root, "project"),
  };
}

export async function runFixtures(args = [], { stdio = "inherit" } = {}) {
  const root = mkdtempSync(join(tmpdir(), "mcr-fixtures-"));
  const env = fixtureEnvironment(root);
  for (const name of ["home", "tmp", "project"]) mkdirSync(join(root, name), { mode: 0o700 });
  const files = args.length ? args : readdirSync(join(ROOT, "mcr/server/test")).filter(name => name.endsWith(".test.mjs")).sort().map(name => `mcr/server/test/${name}`);
  try {
    const child = spawn(process.execPath, ["--test", ...files], { cwd: ROOT, env, stdio });
    return await new Promise((done, reject) => {
      child.once("error", reject);
      child.once("close", (code, signal) => done(code ?? (signal ? 1 : 0)));
    });
  } finally { rmSync(root, { recursive: true, force: true }); }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try { process.exitCode = await runFixtures(process.argv.slice(2)); }
  catch { console.error("MCR fixtures could not start"); process.exitCode = 1; }
}
