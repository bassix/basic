// Start of the MCR service (R-51-01): `node mcr/server/main.mjs`. Serves the frontend and API on 127.0.0.1 (or the
// address from MCR_BIND) and starts collection for as long as the process runs. Configuration: mcr/README.md.
import { realpathSync } from "node:fs";
import { homedir } from "node:os";
import { fileURLToPath } from "node:url";
import { createAilogAdapter } from "./adapters/ailog.mjs";
import { readLogMessage } from "./adapters/ailog-message.mjs";
import { createGitAdapter } from "./adapters/git.mjs";
import { createPlanAdapter } from "./adapters/plan.mjs";
import { createRetroAdapter } from "./adapters/retro.mjs";
import { createStatsAdapter } from "./adapters/stats.mjs";
import { killAllGroups, whenGroupsClosed } from "./adapters/run-fixed.mjs";
import { createGiteaAdapter } from "./adapters/gitea.mjs";
import { Collector } from "./collector.mjs";
import { ConfigError, loadConfig } from "./config.mjs";
import { startServer } from "./http.mjs";
import { SnapshotStore } from "./store.mjs";
import { ListReadModel } from "./list-read-model.mjs";
import { createObservedRedactor } from "./redact.mjs";
import { createTaskRoutes } from "./routes/tasks.mjs";
import { createServicesRoute } from "./services.mjs";
import { createQaAccountsRoute } from "./qa-accounts.mjs";
import { createSignIn, resolveTargets } from "./qa-sign-in-targets.mjs";
import { createWorkbench } from "./workbench/index.mjs";
import { LogHistoryStore } from "./log-history-store.mjs";
import { LogHistory } from "./log-history.mjs";
import { TokenSourceImporter, TokenSourceStore } from "./token-sources.mjs";
import { createStoragePolicy } from "./storage-secrets.mjs";
import { readRetrospective } from "./retro-reader.mjs";

export function createService(config) {
  const store = new SnapshotStore(config.dataDir, { secrets: [config.gitea?.token, config.workbench?.pullToken] });
  store.load();
  const root = config.projectRoot;
  const adapters = [
    createGitAdapter({ root, tmpDir: store.tmpDir }),
    createAilogAdapter({ root }),
    createPlanAdapter({ root }),
    createRetroAdapter({ root }),
    createStatsAdapter({ root, tmpDir: store.tmpDir }),
    createGiteaAdapter({ gitea: config.gitea, approvers: config.approvers, decisionRelays: config.decisionRelays }),
  ];
  const historyStore = new LogHistoryStore({ db: store.db, write: (action) => store.write(action),
    sanitize: createStoragePolicy({ secrets: [config.gitea?.token, config.workbench?.pullToken] }) });
  const tokenStore = new TokenSourceStore({
    db: store.db,
    write: (action) => store.write(action),
    hostRoot: config.tokenSources.hostRoot,
    sanitize: createStoragePolicy({ secrets: [config.gitea?.token, config.workbench?.pullToken] }),
  });
  const logHistory = new LogHistory({ store: historyStore, root, tokenStore, projectStart: config.projectStart, gitea: config.gitea });
  const tokenImporter = new TokenSourceImporter({ store: tokenStore, root, tmpDir: store.tmpDir, ...config.tokenSources, onChange: () => logHistory.notify() });
  const readModel = new ListReadModel(store);
  const collector = new Collector({ adapters, store, readModel, intervalS: config.intervalS, timeouts: { git: 15000, ailog: 20000, stats: 120000, gitea: 18000 }, logHistory });
  logHistory.onChange = () => { if (!collector.stopped) collector.publish(new Date(), false); };
  return { store, collector, logHistory, tokenImporter };
}

export function createWorkbenchWiring({ config, store, redact, create = createWorkbench }) {
  if (!config.workbenchEnabled) return { workbench: null, tasks: createTaskRoutes({ enabled: false }) };
  const workbench = create({ config, store, redact });
  return { workbench, tasks: createTaskRoutes({ runner: workbench }) };
}

async function main() {
  let config;
  try {
    config = loadConfig();
  } catch (error) {
    console.error(`MCR: Invalid configuration: ${error instanceof ConfigError ? error.message : "unknown error"}`);
    process.exit(2);
  }
  let collector;
  let store;
  let workbench = null;
  let tasks;
  let logHistory;
  let tokenImporter;
  const redact = createObservedRedactor({ root: config.projectRoot, home: homedir() });
  try {
    ({ collector, store, logHistory, tokenImporter } = createService(config));
    // Also release the lease on a failed bind or a forced process exit.
    process.on("exit", () => {
      killAllGroups();
      if (store.db.isOpen) {
        try { store.close(); } catch { console.error("MCR: could not close storage on exit"); }
      }
    });
    ({ workbench, tasks } = createWorkbenchWiring({ config, store, redact }));
  } catch (error) {
    // Fixed message without paths and without stack trace (R-51-14).
    console.error(`MCR: Storage unusable (${typeof error?.code === "string" ? error.code : "error"})`);
    process.exit(4);
  }
  let server;
  try {
    const qaTargets = resolveTargets(config);
    server = await startServer({
      collector,
      frontendDir: config.frontendDir,
      port: config.port,
      bind: config.bind,
      hostNames: config.hostNames,
      readLog: (file) => readLogMessage({ root: config.projectRoot, file }),
      readRetro: number => readRetrospective(config.projectRoot, number),
      sanitizeRetro: createStoragePolicy({ secrets: [config.gitea?.token, config.workbench?.pullToken] }),
      redact,
      tasks,
      qaAccounts: createQaAccountsRoute({
        ...config.qaAccounts,
        targets: qaTargets,
        signIn: createSignIn({ targets: qaTargets }),
      }),
      services: createServicesRoute({ config, snapshot: () => collector.view().snapshot ?? null }),
    });
  } catch (error) {
    console.error(`MCR: Port ${config.port} unavailable (${error.code ?? "error"})`);
    process.exit(3);
  }
  const stop = createShutdown({ server, store, workbench, collector, logHistory, tokenImporter });
  for (const name of ["SIGINT", "SIGTERM", "SIGHUP"]) process.on(name, stop);
  collector.start();
  void logHistory.start();
  void tokenImporter.start();
  const reach = config.lanExposure ? `http://127.0.0.1:${config.port}/ and on explicitly allowed LAN hosts (trusted network only; non-production QA accounts and workbench actions have no login)` : `http://127.0.0.1:${config.port}/`;
  console.log(`MCR: ${reach} · Sources every ${config.intervalS} s · Gitea: ${config.gitea.unavailableReason ?? "configured"}`);
}

export function createShutdown({ server, store, workbench, collector, logHistory, tokenImporter }, exit = process.exit) {
  let stopping = false;
  return async () => {
    if (stopping) return exit(1);
    stopping = true;
    // Allow the workbench's five-second cancellation grace, but bound the whole drain.
    const deadline = setTimeout(() => exit(1), 8000);
    if (workbench) {
      try {
        await workbench.shutdown();
        workbench.assertCanStop();
      } catch {
        // A memory-only task result needs repair and a later retry of the signal.
        clearTimeout(deadline);
        console.error("MCR: shutdown deferred; task result awaiting durable storage");
        stopping = false;
        return;
      }
    }
    const closed = new Promise(resolve => server.close(resolve));
    server.closeAllConnections();
    await Promise.all([closed, collector.stop(), logHistory.stop(), tokenImporter.stop()]);
    store.close();
    let timer;
    await Promise.race([whenGroupsClosed(), new Promise(resolve => { timer = setTimeout(resolve, 2000); })]);
    clearTimeout(timer);
    clearTimeout(deadline);
    exit(0);
  };
}

// isMainModule compares file paths, not URLs: a checkout path with spaces or umlauts is percent-encoded in
// import.meta.url, and argv[1] can be a symbolic link (#17).
export function isMainModule(moduleUrl, argvPath) {
  if (!argvPath) return false;
  try {
    return realpathSync(fileURLToPath(moduleUrl)) === realpathSync(argvPath);
  } catch {
    return false;
  }
}

if (isMainModule(import.meta.url, process.argv[1])) main();
