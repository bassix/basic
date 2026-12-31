import { execFile, fork, spawn } from 'node:child_process';
import { constants } from 'node:os';

const probeIntervalMs = 2_000;
const missedProbes = 3;
const shutdownGraceMs = 5_000;
// An admin watcher that has run this long is healthy: its next restart waits the short first delay again (#2317).
const healthyRunMs = 600_000;

function runWatcher(args) {
  // This child is the detached group leader. Keep it alive until cleanup so a recycled
  // group ID can never be signalled by the coordinator after reaping the leader.
  const killOwnGroup = () => process.kill(-process.pid, 'SIGKILL');
  let stopping = false;

  function stop() {
    if (stopping) return;

    stopping = true;
    process.kill(-process.pid, 'SIGTERM');
    // Give helpers the full grace period, even when Yarn exits first.
    setTimeout(killOwnGroup, shutdownGraceMs);
  }

  process.on('SIGINT', stop);
  process.on('SIGTERM', stop);
  process.on('disconnect', stop);
  process.on('message', message => {
    if (message === 'stop') stop();
  });

  function failed(outcome) {
    if (stopping) return;
    if (process.connected) process.send(outcome, () => {});
    stop();
  }

  const watcher = spawn('yarn', args, { stdio: 'inherit' });
  watcher.once('error', error => failed({ reason: error.message }));
  watcher.once('exit', (code, signal) => failed({ code, signal, reason: signal ?? code }));

  // Yarn can outlive ng serve. Arm only after this launch has actually listened.
  const port = args[args.indexOf('--port') + 1];
  let listening = false;
  let misses = 0;
  function probe() {
    if (stopping) return;
    execFile('nc', ['-z', '127.0.0.1', port], { timeout: probeIntervalMs }, error => {
      if (stopping) return;
      if (!error) {
        listening = true;
        misses = 0;
      } else if (listening && ++misses >= missedProbes) {
        failed({ reason: `port ${port} gone for ${misses} probes` });
        return;
      }
      setTimeout(probe, probeIntervalMs);
    });
  }
  setTimeout(probe, probeIntervalMs);
}

function supervise() {
  let admin;
  let publicServer;
  let adminRestart;
  let adminHealthyRun;
  let retries = 0;
  let stopping = false;

  function stop(exitCode) {
    if (stopping) return;

    stopping = true;
    clearTimeout(adminRestart);
    clearTimeout(adminHealthyRun);
    process.exitCode = exitCode;

    for (const watcher of [publicServer, admin]) {
      if (watcher?.connected) watcher.send('stop', () => {});
    }
  }

  function watch(name, heapMb, args, onClose) {
    const watcher = fork(new URL(import.meta.url), ['watch', ...args], {
      detached: true,
      env: { ...process.env, NODE_OPTIONS: `--max-old-space-size=${heapMb}` },
      stdio: ['inherit', 'inherit', 'inherit', 'ipc'],
    });
    let outcome;
    watcher.on('message', message => { outcome = message; });
    watcher.on('error', error => console.error(`[start-dev] ${name} watcher: ${error.message}`));
    watcher.once('close', (_code, signal) => {
      if (stopping) return;

      if (outcome === undefined || signal !== 'SIGKILL') {
        // The group owner may have died before cleaning up its helpers. Let Docker
        // remove that whole PID namespace before starting either watcher again.
        console.error(`[start-dev] ${name} watcher owner lost; restarting dev container`);
        stop(1);
        return;
      }

      onClose(outcome);
    });
    return watcher;
  }

  function startAdmin() {
    adminHealthyRun = setTimeout(() => { retries = 0; }, healthyRunMs);
    admin = watch(
      'admin',
      process.env.DEV_ADMIN_HEAP_MB || '2048',
      ['ng', 'serve', 'admin', '--host', '0.0.0.0', '--port', '4201', '--poll', '1000'],
      ({ reason }) => {
        admin = undefined;
        clearTimeout(adminHealthyRun);
        const seconds = Math.min(60, 3 * 2 ** retries);
        retries++;
        console.error(`[start-dev] admin watcher exited (${reason}); restart #${retries} in ${seconds}s`);
        adminRestart = setTimeout(startAdmin, seconds * 1000);
      },
    );
  }

  process.on('SIGINT', () => stop(0));
  process.on('SIGTERM', () => stop(0));

  startAdmin();
  publicServer = watch(
    'public',
    process.env.DEV_PUBLIC_HEAP_MB || '2560',
    ['start:public', '--host', '0.0.0.0', '--port', '4000', '--poll', '1000',
      '--proxy-config', 'proxy.conf.mjs'],
    ({ code, signal, reason }) => {
      console.error(`[start-dev] public watcher exited (${reason}); restarting dev container`);
      stop(code ?? (signal ? 128 + constants.signals[signal] : 1));
    },
  );
}

if (process.argv[2] === 'watch' && process.send) {
  runWatcher(process.argv.slice(3));
} else {
  supervise();
}
