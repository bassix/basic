// Local operator tool. It never contacts Gitea, reads QA accounts, starts agents or writes the log source.
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import { DB_NAME, StoreError, regular, storageJail } from "./database.mjs";
import { backupDatabase } from "./db-tool.mjs";
import { SnapshotStore } from "./store.mjs";
import { LogHistoryStore } from "./log-history-store.mjs";
import { backfillLogHistory } from "./log-history-import.mjs";
import { createStoragePolicy } from "./storage-secrets.mjs";
import { loadConfig } from "./config.mjs";

export function historyReport(dataDir) {
  const jail = storageJail(resolve(dataDir));
  if (!regular(jail, DB_NAME)) return { available: false, complete: false, reason: "MCR database does not exist" };
  const db = new DatabaseSync(jail.path(DB_NAME), { readOnly: true });
  try {
    if (!db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='log_history_state'").get()) return { available: false, complete: false, reason: "Historical log metadata has not been imported" };
    return new LogHistoryStore({ db }).report();
  } finally { db.close(); }
}

export async function importHistory(dataDir, projectRoot, { rescan = false, signal } = {}) {
  const dir = resolve(dataDir), root = resolve(projectRoot);
  const previous = historyReport(dir);
  if (previous.complete && !rescan) return { backup: null, report: previous, repeated: true };
  const config = loadConfig({ env: { ...process.env, MCR_PROJECT_ROOT: root, MCR_DATA_DIR: dir,
    MCR_BIND: "127.0.0.1", MCR_PUBLISH_BIND: "127.0.0.1", CADDY_BIND: "127.0.0.1", NGINX_BIND: "127.0.0.1",
    MCR_QA_PROXY_BIND: "127.0.0.1", MCR_QA_NGINX_BIND: "127.0.0.1" } });
  const secrets = [config.gitea?.token, config.workbench?.pullToken];
  // Use the same runtime policy and finish the consistent backup before migration.
  const backup = existsSync(storageJail(dir).path(DB_NAME)) ? await backupDatabase(dir, `before-history-${Date.now()}.db`, { secrets }) : null;
  const store = new SnapshotStore(dir, { secrets });
  try {
    store.load();
    const history = new LogHistoryStore({ db: store.db, write: (action) => store.write(action), sanitize: createStoragePolicy({ secrets }) });
    if (rescan) history.reconcileSubagentActors();
    const report = await backfillLogHistory({ root, history, signal, rescan });
    return { backup, report, repeated: false };
  } finally { store.close(); }
}

if (process.argv[1] && pathToFileURL(resolve(process.argv[1])).href === import.meta.url) {
  const [command, dir, root, ...extra] = process.argv.slice(2);
  const controller = new AbortController();
  const abort = () => controller.abort();
  process.once("SIGINT", abort); process.once("SIGTERM", abort);
  try {
    if (!dir || extra.length || !["report", "backfill", "rescan"].includes(command) || (command === "report" ? root : !root)) throw new StoreError("USAGE");
    const result = command === "report" ? historyReport(dir) : await importHistory(dir, root, { rescan: command === "rescan", signal: controller.signal });
    console.log(JSON.stringify(result));
    if (controller.signal.aborted) process.exitCode = 130;
  } catch (error) {
    const code = /^[A-Z_]{1,40}$/.test(error.code ?? "") ? error.code : "HISTORY";
    console.error(`MCR history operation failed (${code})`);
    process.exitCode = 1;
  } finally { process.removeListener("SIGINT", abort); process.removeListener("SIGTERM", abort); }
}
