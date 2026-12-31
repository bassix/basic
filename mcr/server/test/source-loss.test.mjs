// The installed MCR process must remain useful while its separately installed observed checkout is reset.
import { after, test } from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { spawn } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createShutdown } from "../main.mjs";
import { SnapshotStore } from "../store.mjs";
import { startService } from "./helpers/free-port.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const main = join(here, "..", "main.mjs");
const temporary = [];
let child;

function temp(prefix) {
  const path = mkdtempSync(join(tmpdir(), prefix));
  temporary.push(path);
  return path;
}

function request(port, path) {
  return fetch(`http://127.0.0.1:${port}${path}`, { signal: AbortSignal.timeout(250) });
}

async function waitFor(check, timeoutMs = 8000, confirm) {
  const deadline = Date.now() + timeoutMs;
  let lastError;
  while (Date.now() < deadline) {
    let result;
    try {
      result = await check();
    } catch (error) {
      lastError = error;
    }
    if (result) {
      if (!confirm) return result;
      // Confirm recovery within the same polling window. Repeat the probe only on timeout.
      try {
        return await confirm();
      } catch (error) {
        if (error.name !== "TimeoutError") throw error;
        lastError = error;
      }
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw lastError ?? new Error("Timed out waiting for MCR response");
}

async function api(port, path) {
  const response = await request(port, path);
  return { status: response.status, body: await response.text() };
}

function sourceStates(response) {
  const sources = JSON.parse(response.body).freshness.sources;
  return Object.fromEntries(sources.map((source) => [source.id, source]));
}

async function start(projectRoot, dataDir) {
  const deadline = Date.now() + 3500;
  const service = await startService((port) => spawn(process.execPath, [main], {
    cwd: dirname(main),
    env: {
      PATH: process.env.PATH,
      HOME: tmpdir(),
      TMPDIR: tmpdir(),
      TZ: "UTC",
      MCR_PROJECT_ROOT: projectRoot,
      MCR_DATA_DIR: dataDir,
      MCR_PORT: String(port),
      MCR_BIND: "127.0.0.1",
      MCR_SOURCE_INTERVAL: "5",
    },
    stdio: ["ignore", "pipe", "pipe"],
  }), deadline);
  child = service.child;
  const { port, exited, diagnostics } = service;
  try {
    await waitFor(async () => {
      if (child.exitCode !== null) throw new Error(`MCR exited (${child.exitCode}): ${diagnostics()}`);
      const response = await api(port, "/api/health");
      return response.status === 200 ? JSON.parse(response.body) : null;
    }, deadline - Date.now());
  } catch (error) {
    child.kill("SIGTERM");
    let timer;
    try {
      await Promise.race([exited, new Promise((resolve) => { timer = setTimeout(resolve, 1500); })]);
    } finally {
      clearTimeout(timer);
    }
    if (child.exitCode === null) {
      child.kill("SIGKILL");
      await exited;
    }
    throw new Error(`${error.message}; MCR stderr: ${diagnostics() || "(empty)"}`);
  }
  return { port, exited };
}

async function stop(exited) {
  if (!child || child.exitCode !== null) return;
  child.kill("SIGTERM");
  let timer;
  try {
    await Promise.race([exited, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error("MCR did not stop after SIGTERM")), 9000); })]);
  } finally {
    clearTimeout(timer);
  }
  if (child.exitCode === null) {
    child.kill("SIGKILL");
    await exited;
    throw new Error("MCR required SIGKILL after its SIGTERM shutdown timeout");
  }
  child = null;
}

after(() => {
  if (child && child.exitCode === null) child.kill("SIGKILL");
  for (const path of temporary) rmSync(path, { recursive: true, force: true });
});

test("recovery requires a new snapshot after a health timeout and exposes failed probes", async () => {
  let snapshots = 0;
  const check = () => ++snapshots;
  const response = await waitFor(check, 7500, () => {
    if (snapshots === 1) throw new DOMException("late", "TimeoutError");
    return { status: 503 };
  });
  assert.equal(snapshots, 2);
  assert.equal(response.status, 503);
  await assert.rejects(waitFor(check, 7500, () => { throw new Error("broken"); }), /broken/);
  assert.equal(snapshots, 3);
});

test("shutdown closes the listener and releases the SQLite lease before exit", async () => {
  const dataDir = temp("mcr-shutdown-");
  const store = new SnapshotStore(dataDir);
  store.load();
  const calls = [];
  const server = { close(done) { calls.push("close"); done(); }, closeAllConnections() { calls.push("disconnect"); } };
  const reader = { stop() {} };
  const workbench = { shutdown() {}, assertCanStop() {} };
  const shutdown = createShutdown({ server, store, workbench, collector: reader, logHistory: reader, tokenImporter: reader },
    code => calls.push([code, store.db.isOpen]));
  try {
    await shutdown();
    assert.deepEqual(calls, ["close", "disconnect", [0, false]]);
    const db = new DatabaseSync(join(dataDir, "mcr.db"), { readOnly: true });
    try { assert.equal(db.prepare("SELECT count(*) AS n FROM writer_leases").get().n, 0); }
    finally { db.close(); }
  } finally { store.close(); }
});

test("SIGTERM closes the service with no lease left for the next start", async () => {
  const dataDir = temp("mcr-stop-");
  const { exited } = await start(temp("mcr-project-"), dataDir);
  const leases = () => {
    const db = new DatabaseSync(join(dataDir, "mcr.db"), { readOnly: true });
    try { return db.prepare("SELECT pid FROM writer_leases").all().map(row => row.pid); }
    finally { db.close(); }
  };
  try { assert.deepEqual(leases(), [child.pid]); }
  finally { await stop(exited); }
  assert.deepEqual(await exited, { code: 0, signal: null });
  assert.deepEqual(leases(), []);
});

const planFixture = (marker) => `# Plan\n\n## Sprints\n\n| Sprint | Goal, visible in the browser or via curl | Backlog | Release | State |\n|---|---|---|---|---|\n| 1 | ${marker} | 10-foundation/11-example.md | v0.1.0 | active |\n\nReleases: v0.1.0 after sprint 1 (visible website).\n`;
const logFixture = (marker) => `# 2026-11-04 12:00:00 CET · codex → claude-code\n\n\`\`\`yaml\nevent: ${marker}\nissue: 486\n\`\`\`\n`;

test("MCR stays healthy and collects observed-root recovery without leaking paths", { timeout: 27000 }, async () => {
  const userRoot = join(temp("mcr-observed-missing-"), "checkout");
  const owned = temp("mcr-installed-state-");
  const dataDir = join(owned, "state");
  const { port, exited } = await start(userRoot, dataDir);
  try {
    const html = await api(port, "/");
    assert.equal(html.status, 200);
    assert.match(html.body, /MCR|Control room/i);
    let health = await api(port, "/api/health");
    assert.equal(health.status, 200);
    const startedAt = JSON.parse(health.body).started_at;
    const firstSnapshot = await api(port, "/api/snapshot");
    assert.equal(firstSnapshot.status, 200);
    assert.match(firstSnapshot.body, /unavailable/i, "missing observed sources are reported as unavailable");
    assert.equal(firstSnapshot.body.includes(userRoot), false);
    assert.equal(existsSync(userRoot), false, "startup must not create the observed checkout");

    mkdirSync(join(userRoot, "plan"), { recursive: true });
    mkdirSync(join(userRoot, "ai-log"), { recursive: true });
    writeFileSync(join(userRoot, "plan", "README.md"), planFixture("recovered-plan-marker"));
    writeFileSync(join(userRoot, "ai-log", "fixture.md"), logFixture("recovered-log-marker"));
    const recovered = await waitFor(async () => {
      const response = await api(port, "/api/snapshot");
      return response.status === 200 && response.body.includes("recovered-plan-marker") && response.body.includes("recovered-log-marker") ? response : null;
    }, 7500, () => api(port, "/api/health"));
    assert.equal(recovered.status, 200);

    rmSync(userRoot, { recursive: true, force: true });
    assert.equal(existsSync(userRoot), false, "the complete observed checkout is absent during reset");
    const failed = await waitFor(async () => {
      const response = await api(port, "/api/snapshot");
      if (response.status !== 200) return null;
      const sources = sourceStates(response);
      return ["plan", "ailog"].every((id) => sources[id]?.failures > 0 && sources[id]?.error) ? response : null;
    }, 7500);
    assert.equal(failed.body.includes(userRoot), false);
    assert.equal(failed.body.includes("/Users/"), false);
    assert.equal(existsSync(userRoot), false, "readers must not recreate the observed checkout");

    mkdirSync(join(userRoot, "plan"), { recursive: true });
    mkdirSync(join(userRoot, "ai-log"), { recursive: true });
    writeFileSync(join(userRoot, "plan", "README.md"), planFixture("recovered-again-plan-marker"));
    writeFileSync(join(userRoot, "ai-log", "fixture.md"), logFixture("recovered-again-log-marker"));
    health = await waitFor(async () => {
      const response = await api(port, "/api/snapshot");
      if (response.status !== 200 || !response.body.includes("recovered-again-plan-marker") || !response.body.includes("recovered-again-log-marker")) return null;
      const sources = sourceStates(response);
      return ["plan", "ailog"].every((id) => sources[id]?.failures === 0 && sources[id]?.error === null) ? response : null;
    }, 7500, () => api(port, "/api/health"));
    assert.equal(health.status, 200);
    assert.equal(JSON.parse(health.body).started_at, startedAt);
    assert.equal(child.exitCode, null, "the original service process remains alive");
    assert.deepEqual(readdirSync(userRoot).sort(), ["ai-log", "plan"], "MCR state must stay outside the observed checkout");
  } finally {
    await stop(exited);
  }
});

test("MCR starts when the configured observed root is a file", { timeout: 10000 }, async () => {
  const parent = temp("mcr-observed-file-");
  const userRoot = join(parent, "checkout");
  writeFileSync(userRoot, "not a checkout");
  const owned = temp("mcr-installed-state-");
  const { port, exited } = await start(userRoot, join(owned, "state"));
  try {
    assert.equal((await api(port, "/")).status, 200);
    const health = await api(port, "/api/health");
    assert.equal(health.status, 200);
    const snapshot = await api(port, "/api/snapshot");
    assert.equal(snapshot.status, 200);
    assert.match(snapshot.body, /unavailable/i, "file-valued observed root is reported as unavailable");
    assert.equal(snapshot.body.includes(userRoot), false);
    assert.equal(snapshot.body.includes("/Users/"), false);
    assert.equal(child.exitCode, null);
    assert.equal(readFileSync(userRoot, "utf8"), "not a checkout", "the observed file must not be modified");
  } finally {
    await stop(exited);
  }
});
