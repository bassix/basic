#!/bin/bash
# Exercise the actual dev launcher and optional admin build with public-only and later combined skeletons.
set -u
. "$(dirname "$0")/lib.sh"
if ! command -v node >/dev/null 2>&1; then
  echo 'SKIP node-launchers: Node is not installed'
  exit 0
fi
mkdir -p "$T_DIR/workspace" "$T_DIR/stubs"
export YARN_CALLS="$T_DIR/yarn-calls"
cat > "$T_DIR/stubs/yarn" <<'SH'
#!/bin/sh
printf '%s|%s\n' "$1 $2 $3" "${NODE_OPTIONS:-}" >> "$YARN_CALLS.env"
if [ -n "${YARN_APPEND:-}" ]; then printf '%s\n' "$*" >> "$YARN_CALLS"; else printf '%s\n' "$*" > "$YARN_CALLS"; fi
if [ -n "${WATCHER_FIXTURE:-}" ]; then
  case "$1 $2 $3" in
    "ng serve admin") exec node "$WATCHER_FIXTURE" admin ;;
    "start:public --host 0.0.0.0") exec node "$WATCHER_FIXTURE" public ;;
  esac
fi
exit "${YARN_EXIT:-0}"
SH
# Probe only fixture markers, never a real listener on the host.
cat > "$T_DIR/stubs/nc" <<'SH'
#!/bin/sh
[ "$1 $2" = '-z 127.0.0.1' ] && [ -f "listening-$3" ] || exit 1
touch "probed-$3"
SH
chmod +x "$T_DIR/stubs/yarn" "$T_DIR/stubs/nc"
export PATH="$T_DIR/stubs:$PATH"
cd "$T_DIR/workspace" || exit 1
printf '%s\n' '{"scripts":{"start:public":"ng serve public"}}' > package.json
run /bin/sh "$T_ROOT/docker/node/start-dev.sh"
assert_rc 0 'public-only skeleton starts without start:docker'
assert_contains "$YARN_CALLS" 'start:public --host 0.0.0.0 --port 4000' 'fallback listens on the nginx upstream port'
assert_contains "$YARN_CALLS" '--poll 1000' 'bind mount watcher polls for changes'
assert_contains "$YARN_CALLS" '--proxy-config proxy.conf.mjs' 'direct dev access proxies API and media'
# With an admin project the launcher also starts the admin watch on 4201 (nginx admin-dev.inc), after the tokens.
printf '%s\n' '{"projects":{"public":{},"admin":{},"mcr":{}}}' > angular.json
rm -f "$YARN_CALLS"
run env YARN_APPEND=1 /bin/sh "$T_ROOT/docker/node/start-dev.sh"
assert_rc 0 'admin workspace starts public and admin'
for _ in 1 2 3 4 5 6 7 8 9 10; do grep -q 'ng serve admin' "$YARN_CALLS" && break; sleep 0.2; done
assert_contains "$YARN_CALLS" 'ng serve admin --host 0.0.0.0 --port 4201 --poll 1000' 'admin watch listens on the nginx admin upstream port'
run grep -q 'ng serve mcr' "$YARN_CALLS"
assert_rc 1 'a historical mcr project never starts in the product Node launcher'
assert_contains "$YARN_CALLS" 'tokens:build' 'tokens are built before the admin watch'
assert_contains "$YARN_CALLS" 'start:public --host 0.0.0.0 --port 4000' 'public still starts with the admin'
for _ in 1 2 3 4 5 6 7 8 9 10; do grep -q '^ng serve admin' "$YARN_CALLS.env" && break; sleep 0.2; done
assert_contains "$YARN_CALLS.env" 'ng serve admin|--max-old-space-size=2048' 'the admin dev server has its own heap cap'
assert_contains "$YARN_CALLS.env" 'start:public --host 0.0.0.0|--max-old-space-size=2560' 'the public dev server has its own heap cap'
# Use real isolated process groups to exercise loss of the admin launcher and its helper.
cat > "$T_DIR/watcher-fixture.mjs" <<'JS'
import { spawn } from 'node:child_process';
import { appendFileSync, existsSync } from 'node:fs';

const control = process.env.WATCHER_CONTROL;
const role = process.argv[2];
process.on('SIGTERM', () => {
  if (!existsSync(`${control}/ignore-term`)) process.exit(0);
});
setInterval(() => {
  if (existsSync(`${control}/stop`)) process.exit(0);
  if (existsSync(`${control}/crash-${process.pid}`)) process.kill(process.pid, 'SIGKILL');
}, 25);
setTimeout(() => process.exit(0), 30_000).unref();

if (role !== 'helper') {
  const helper = spawn(process.execPath, [process.argv[1], 'helper'], { stdio: 'ignore' });
  appendFileSync(process.env.WATCHER_EVENTS, `${role} ${process.pid} ${helper.pid}\n`);
}
JS
cat > "$T_DIR/watcher-recovery.mjs" <<'JS'
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { readFileSync, writeFileSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

const eventsPath = process.env.WATCHER_EVENTS;
const control = process.env.WATCHER_CONTROL;
const events = name => readFileSync(eventsPath, 'utf8').trim().split('\n')
  .filter(line => line.startsWith(`${name} `))
  .map(line => line.split(' ').slice(1).map(Number));

function running(pid) {
  if (process.platform === 'linux') {
    // The tooling CI image has procfs but does not install ps.
    try {
      const stat = readFileSync(`/proc/${pid}/stat`, 'utf8');
      return stat[stat.lastIndexOf(')') + 2] !== 'Z';
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ESRCH') throw error;
      return false;
    }
  }

  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    if (error.code !== 'ESRCH') throw error;
    return false;
  }
}

async function until(predicate, description) {
  for (let attempt = 0; attempt < 160; attempt++) {
    if (predicate()) return;
    await delay(50);
  }
  assert.fail(description);
}

writeFileSync(eventsPath, '');
const supervisor = spawn(process.execPath, ['--require', './clock.cjs', process.argv[2]], {
  stdio: ['ignore', 'inherit', 'pipe'],
});
let log = '';
supervisor.stderr.on('data', data => { log += data; });
const stopped = once(supervisor, 'exit');
try {
  await until(() => events('admin').length === 1 && events('public').length === 1, 'both watchers started');
  const [publicPids] = events('public');
  const [[firstAdmin, firstHelper]] = events('admin');
  writeFileSync(`${control}/crash-${firstAdmin}`, '');

  await until(() => events('admin').length === 2, 'admin watcher restarted');
  const [, [replacement, replacementHelper]] = events('admin');
  assert.notEqual(replacement, firstAdmin);
  assert.ok(running(replacement), 'replacement is alive');
  await until(() => !running(firstHelper), 'exited admin watcher has no live helper');
  assert.deepEqual(events('public'), [publicPids], 'public was started only once');
  assert.ok(publicPids.every(running), 'the original public watcher and helper are still alive');

  // Stop while an admin retry is pending. No new admin watcher may start on planned shutdown.
  const healthyRun = Boolean(process.env.HEALTHY_RUN_MS);
  if (healthyRun) await delay(Number(process.env.HEALTHY_RUN_MS) * 4);
  writeFileSync(`${control}/crash-${replacement}`, '');
  await until(() => !running(replacementHelper), 'retry has begun and the old helper exited');
  if (healthyRun) {
    await until(() => log.split('restart #1 in 3s').length === 3, 'a healthy run resets the retry delay');
    assert.ok(!log.includes('restart #2'), 'a healthy run resets the retry counter');
  } else {
    await until(() => log.includes('restart #2 in 6s'), 'second retry is pending');
  }
  writeFileSync(`${control}/ignore-term`, '');
  const shutdownStarted = performance.now();
  supervisor.kill('SIGTERM');
  await until(() => supervisor.exitCode !== null || supervisor.signalCode !== null, 'supervisor stops');
  assert.deepEqual(await stopped, [0, null], 'planned shutdown exits cleanly');
  assert.ok(performance.now() - shutdownStarted >= 190, 'TERM-resistant public watcher gets its grace period');
  await until(() => !publicPids.some(running), 'shutdown escalates and stops public and its helper');
  assert.equal(events('admin').length, 2, 'planned shutdown cancels the queued restart');
} finally {
  writeFileSync(`${control}/stop`, '');
  if (supervisor.exitCode === null && supervisor.signalCode === null) supervisor.kill('SIGKILL');
  await stopped;
  await until(
    () => [...events('admin'), ...events('public')].flat().every(pid => !running(pid)),
    'fixture cleanup completes',
  );
}
JS
# Scale supervisor delays by 25, including those in its forked group owners. HEALTHY_RUN_MS replaces the ten minutes of a healthy run.
cat > clock.cjs <<'JS'
const later = global.setTimeout;
const healthyRun = Number(process.env.HEALTHY_RUN_MS) || 600_000;
global.setTimeout = (fn, ms, ...args) => later(fn, ms === 600_000 ? healthyRun : ms / 25, ...args);
JS
for healthy_run in '' 100; do
  rm -rf "$T_DIR/watcher-control"
  mkdir "$T_DIR/watcher-control"
  run env WATCHER_FIXTURE="$T_DIR/watcher-fixture.mjs" WATCHER_EVENTS="$T_DIR/watcher-events" \
    WATCHER_CONTROL="$T_DIR/watcher-control" HEALTHY_RUN_MS="$healthy_run" \
    node "$T_DIR/watcher-recovery.mjs" "$T_ROOT/docker/node/start-dev-supervisor.mjs"
  assert_rc 0 "admin recovers in isolation, and planned shutdown cancels retry and escalates for stuck workers${healthy_run:+; a healthy run resets the delay}"
done
# Abort a grandchild without producing core files.
ulimit -c 0
run env WATCHER_FIXTURE="$T_ROOT/bin/tests/fixtures/start-dev-supervisor.mjs" \
  node "$T_ROOT/bin/tests/fixtures/start-dev-supervisor.mjs" "$T_ROOT/docker/node/start-dev-supervisor.mjs"
assert_rc 0 'a lost listener recovers even when Yarn survives an aborted server'
# The dev health check fails when the admin dev server is gone and passes when every started server listens.
for tool in wget nc; do
  printf '#!/bin/sh\nexit "${%s_RC:-0}"\n' "$(echo $tool | tr a-z A-Z)" > "$T_DIR/stubs/$tool"
  chmod +x "$T_DIR/stubs/$tool"
done
run /bin/sh "$T_ROOT/docker/node/healthcheck-dev.sh"
assert_rc 0 'health check passes while public and admin dev servers answer'
run env NC_RC=1 /bin/sh "$T_ROOT/docker/node/healthcheck-dev.sh"
assert_rc 1 'health check fails when the admin dev server is gone'
run env WGET_RC=1 /bin/sh "$T_ROOT/docker/node/healthcheck-dev.sh"
assert_rc 1 'health check fails when the public dev server is gone'
rm -f angular.json
run env NC_RC=1 /bin/sh "$T_ROOT/docker/node/healthcheck-dev.sh"
assert_rc 0 'a public-only workspace expects no admin dev server'
printf '%s\n' '{"projects":{"public":{},"admin":{}}}' > angular.json
printf '%s\n' '{"scripts":{"start:docker":"combined launcher"}}' > package.json
run env NC_RC=1 /bin/sh "$T_ROOT/docker/node/healthcheck-dev.sh"
assert_rc 0 'a combined launcher is checked by its public port only'
printf '%s\n' '{"scripts":{"start:public":"ng serve public"}}' > package.json
rm -f angular.json
printf '%s\n' '{"scripts":{"start:docker":"combined launcher","build:admin":"ng build admin"}}' > package.json
run /bin/sh "$T_ROOT/docker/node/start-dev.sh"
assert_rc 0 'combined skeleton uses its launcher'
assert_eq "$(cat "$YARN_CALLS")" start:docker 'start:docker takes precedence'
run env YARN_EXIT=7 /bin/sh "$T_ROOT/docker/node/start-dev.sh"
assert_rc 7 'launcher failure is propagated'
# Run the conditional from the Dockerfile itself so build failures cannot become an empty placeholder.
sed -n '/^RUN if node /,/^    fi/p' "$T_ROOT/docker/php/Dockerfile" | sed -e '1s/^RUN //' -e 's/\\$//' > "$T_DIR/build-admin.sh"
run /bin/sh -e "$T_DIR/build-admin.sh"
assert_rc 0 'admin script is built when present'
assert_eq "$(cat "$YARN_CALLS")" build:admin 'admin build invokes Yarn'
run env YARN_EXIT=8 /bin/sh -e "$T_DIR/build-admin.sh"
assert_rc 8 'admin build failure is propagated'
printf '%s\n' '{"scripts":{"build:public":"ng build public"}}' > package.json
rm -f "$YARN_CALLS"
run /bin/sh -e "$T_DIR/build-admin.sh"
assert_rc 0 'public-only skeleton produces the admin COPY placeholder'
[ -d dist/admin/browser ] && [ -z "$(ls -A dist/admin/browser)" ] && pass 'admin placeholder is an empty directory' || fail 'admin placeholder is missing or nonempty'
[ ! -f "$YARN_CALLS" ] && pass 'absent admin script never invokes Yarn' || fail 'unexpected admin build'
finish
