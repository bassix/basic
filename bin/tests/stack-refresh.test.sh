#!/bin/bash
# Runs the refresh and dependency helper with recorded Docker calls and a real fixture installation.
. "$(dirname "$0")/lib.sh"

SCRIPT="$T_ROOT/bin/stack-refresh.sh"
TREE="$T_DIR/tree"
FAKE="$T_DIR/fakebin"
LOG="$T_DIR/calls"
mkdir -p "$FAKE" "$TREE/bin" "$TREE/frontend/node_modules"
fixtures="$T_ROOT/bin/tests/fixtures/stack-refresh"
cp "$fixtures/docker.sh" "$FAKE/docker"
cp "$fixtures/git.sh" "$FAKE/git"
cp "$fixtures/yarn.sh" "$FAKE/yarn"
cp "$fixtures/sleep.sh" "$FAKE/sleep"
cp "$fixtures/migrate.sh" "$TREE/bin/db-migrate.sh"
export FAKE_REAL_MKTEMP
FAKE_REAL_MKTEMP=$(command -v mktemp)
cp "$fixtures/mktemp.sh" "$FAKE/mktemp"
chmod +x "$FAKE/"* "$TREE/bin/db-migrate.sh"
printf 'APP_NAME=demo\nSECRET=top-secret-value\n' >"$TREE/.env"
printf '{}\n' >"$TREE/frontend/package.json"
printf 'initial lock\n' >"$TREE/frontend/yarn.lock"
printf 'nodeLinker: node-modules\n' >"$TREE/frontend/.yarnrc.yml"
export FAKE_LOG="$LOG" FAKE_FRONTEND="$TREE/frontend" FAKE_STOPPED="$T_DIR/stopped"
export FAKE_RUNNING='demo_php demo_node' FAKE_MODULES=volume
export FAKE_WORKING_DIR="$TREE" FAKE_FOREIGN_DIR="$T_DIR/another-checkout"
mkdir -p "$FAKE_FOREIGN_DIR"
export FAKE_FAILURE_EXIT=23 FAKE_MEMORY_BYTES=5368709120
export FAKE_TMPFS='/tmp:size=64m'
export STACK_REFRESH_HEALTH_ATTEMPTS=2
export PATH="$FAKE:$PATH"

refresh() { run "$SCRIPT" "$TREE" before after; }
reset_calls() {
	: >"$LOG"
	rm -f "$FAKE_STOPPED" "$FAKE_STOPPED.health" "$FAKE_STOPPED.pressure"
}
record="$TREE/frontend/node_modules/.basic-dependencies.sha256"

reset_calls
FAKE_RUNNING='' refresh
assert_rc 0 'no running stack is not an error'
assert_eq 'ps --format {{.Names}}' "$(cat "$LOG")" 'an absent stack only lists containers'
assert_eq '' "$(cat "$T_OUT" "$T_ERR")" 'an absent stack prints nothing'

for ownership in foreign missing unreadable foreign-node; do
	reset_calls
	case "$ownership" in
	foreign) FAKE_WORKING_DIR="$FAKE_FOREIGN_DIR" refresh ;;
	missing) FAKE_WORKING_DIR='' refresh ;;
	unreadable) FAKE_OWNER_FAIL=1 refresh ;;
	foreign-node) FAKE_FOREIGN_NODE=1 refresh ;;
	esac
	assert_rc 1 "$ownership ownership refuses refresh"
	assert_contains "$T_ERR" 'Compose working directory does not match this checkout' 'ownership failure explains the refusal'
	assert_not_contains "$LOG" 'exec ' 'ownership failure runs no command in a container'
	assert_not_contains "$LOG" 'stop ' 'ownership failure never stops a container'
done

reset_calls
printf 'export APP_NAME="demo"\n' >"$TREE/.env"
refresh
assert_rc 0 'an exported quoted APP_NAME is accepted'
assert_file "$record" 'exported APP_NAME reaches dependency refresh'
rm -f "$record"
printf 'APP_NAME=demo\nSECRET=top-secret-value\n' >"$TREE/.env"

reset_calls
FAKE_HANDBOOK='' FAKE_CHANGED=design/tokens.json refresh
assert_rc 1 'missing handbook mount stops Node refresh'
assert_contains "$T_ERR" 'Run make up' 'refresh explains how to restore the mount'
assert_not_contains "$LOG" 'stop ' 'stale mounts never stop watchers'
assert_not_contains "$LOG" 'yarn ' 'stale mounts skip token generation'

reset_calls
refresh
assert_rc 0 'a missing install record establishes the dependency baseline'
assert_file "$record" 'successful install and tokens publish a content record'
assert_contains "$T_ERR" 'yarn install + tokens:build Node start' 'summary names dependency work and intentional start'
assert_contains "$T_ERR" 'Node health' 'successful repair waits for a healthy dev server'
assert_contains "$LOG" 'sleep 5' 'a starting server is probed again before reporting success'
assert_not_contains "$T_ERR" 'top-secret-value' 'the environment canary never reaches output'
assert_not_contains "$LOG" 'exec demo_node yarn install' 'watchers never share the installation process'
assert_contains "$LOG" '--volumes-from demo_node --workdir /app --user node' 'installer shares the actual container mounts as node'
assert_contains "$LOG" '--read-only --cap-drop ALL --security-opt no-new-privileges' 'installer retains container hardening'
assert_contains "$LOG" "--memory $FAKE_MEMORY_BYTES --entrypoint bash sha256:fixture" 'installer uses the running image and memory limit'
assert_eq "$(printf 'yarn --version\nstop demo_node\nyarn install --immutable\nyarn tokens:build\nstart demo_node')" \
	"$(grep -E '^(stop |start |yarn )' "$LOG")" 'probe precedes one stop, install and tokens, then exactly one start'
assert_eq 2 "$(grep -c -- '--tmpfs /tmp:size=64m' "$LOG")" 'probe and install both inherit the running tmpfs'
assert_eq 2 "$(grep -c -- 'run --rm -i --pull never' "$LOG")" 'both installer containers are removed and never pull an image'
probe_form=$(grep '^run ' "$LOG" | head -n 1)
install_form=$(grep '^run ' "$LOG" | tail -n 1)
assert_eq "$install_form" "${probe_form%probe}install" 'probe and install use the same container form'
assert_eq 1 "$(wc -l <"$T_ERR" | tr -d ' ')" 'successful refresh has one summary line'

for refresh_number in first second; do
	reset_calls
	refresh
	assert_rc 0 "$refresh_number unchanged refresh succeeds"
	assert_not_contains "$LOG" 'yarn ' "$refresh_number unchanged refresh runs neither install nor tokens"
	assert_not_contains "$LOG" 'stop ' "$refresh_number unchanged refresh never stops Node"
	assert_not_contains "$LOG" 'start ' "$refresh_number unchanged refresh never starts Node"
	assert_not_contains "$LOG" 'restart ' "$refresh_number unchanged refresh never restarts Node"
	assert_contains "$T_ERR" 'nothing to do' "$refresh_number unchanged refresh reports no work"
done

for changes in '' design; do
	reset_calls
	FAKE_CHANGED="$changes" FAKE_LAST_HEALTH=$'admin dev server is gone\r\nprobe failed' refresh
	assert_rc 1 'unhealthy Node fails refresh even without work'
	assert_contains "$T_ERR" 'node unhealthy: admin dev server is gone probe failed' 'summary includes the last probe message'
	assert_eq 1 "$(wc -l <"$T_ERR" | tr -d ' ')" 'health output stays on one line'
	assert_not_contains "$T_ERR" 'refreshed:' 'an unhealthy stack never reports success'
	assert_not_contains "$T_ERR" 'nothing to do' 'an unhealthy stack never reports no work'
done

reset_calls
FAKE_HEALTH_STATE_FAIL=1 refresh
assert_rc 1 'a failed final health inspection fails refresh even without work'
assert_contains "$T_ERR" 'node health inspection' 'the failed final health inspection is named'
assert_not_contains "$T_ERR" 'refreshed:' 'a stack whose health is unknown never reports success'

# Preserve the original timestamp while changing bytes: freshness is entirely content based.
cp -p "$TREE/frontend/yarn.lock" "$T_DIR/lock-before"
printf 'changed lock\n' >"$TREE/frontend/yarn.lock"
touch -r "$T_DIR/lock-before" "$TREE/frontend/yarn.lock"
reset_calls
refresh
assert_rc 0 'a lockfile content change installs without a Git change signal'
assert_contains "$LOG" 'yarn install --immutable' 'changed bytes with the same timestamp trigger installation'
assert_contains "$LOG" 'yarn tokens:build' 'tokens follow a lockfile change'

touch -t 200001010000 "$TREE/frontend/yarn.lock"
reset_calls
FAKE_CHANGED='frontend/yarn.lock frontend/package.json' refresh
assert_rc 0 'matching content overrides a Git range and timestamp change'
assert_not_contains "$LOG" 'yarn install' 'a Git change already installed does not reinstall'
assert_not_contains "$LOG" 'stop ' 'matching content does not interrupt watchers'

for input in package.json .yarnrc.yml node_modules/.yarn-state.yml; do
	printf 'changed\n' >>"$TREE/frontend/$input"
	reset_calls
	refresh
	assert_rc 0 "$input content drift is repaired"
	assert_contains "$LOG" 'yarn install --immutable' "$input participates in the installed content comparison"
done

rm "$TREE/frontend/node_modules/.yarn-state.yml"
reset_calls
refresh
assert_rc 0 'missing installed Yarn state is repaired'
assert_contains "$LOG" 'yarn install --immutable' 'a record alone cannot prove the volume is installed'

reset_calls
FAKE_CHANGED='backend/composer.lock design/tokens.json' FAKE_UPTODATE_RC=1 refresh
assert_rc 0 'Composer, migrations and token changes coexist with current dependencies'
assert_contains "$LOG" 'composer install --no-interaction' 'changed Composer lockfile installs in PHP'
assert_contains "$LOG" 'migrate' 'pending migrations use the backup wrapper'
assert_contains "$LOG" 'yarn tokens:build' 'design changes rebuild tokens even when dependencies match'
assert_not_contains "$LOG" 'yarn install' 'design-only updates do not reinstall dependencies'
assert_not_contains "$LOG" 'stop ' 'design-only updates do not stop Node'
assert_contains "$T_ERR" 'composer install migrations (backup taken) tokens:build' 'summary names all completed steps'

reset_calls
FAKE_CHANGED=docs/handbook/README.md refresh
assert_rc 0 'a handbook edit refreshes generated chapters'
assert_contains "$LOG" 'yarn tokens:build' 'regenerate handbook even when dependencies match'

for failing_step in install tokens; do
	printf 'new lock for %s\n' "$failing_step" >"$TREE/frontend/yarn.lock"
	reset_calls
	FAKE_FAIL_STEP=$failing_step refresh
	assert_rc 1 "$failing_step failure fails refresh"
	assert_contains "$T_ERR" "fixture $failing_step failure" "$failing_step cause survives command output capture"
	assert_contains "$T_ERR" "exit $FAKE_FAILURE_EXIT" 'failed commands retain their exit status'
	assert_not_contains "$T_ERR" 'nothing to do' 'a failed refresh never claims there was nothing to do'
	assert_contains "$T_ERR" 'Node runs on old dependencies' 'failure names the running fallback'
	assert_not_contains "$T_ERR" 'make up' 'summary never advises the start it already attempted'
	assert_eq 1 "$(grep -c '^start demo_node$' "$LOG")" 'failed repair starts Node exactly once'
	assert_contains "$T_ERR" 'Node health' 'failed repair also checks the recovered server'
	assert_contains "$T_ERR" 'FAILED: yarn install + tokens:build; see causes above' 'summary retains the failed repair step'
	[ ! -e "$FAKE_STOPPED" ] && pass 'failed repair leaves Node running' || fail 'failed repair leaves Node stopped'
	assert_not_contains "$LOG" 'restart demo_node' 'failure never accidentally restarts Node'
	assert_not_contains "$T_ERR" 'progress line 01' 'only the output tail is displayed'
	assert_contains "$T_ERR" 'progress line 30' 'the final command output is retained'
	[ ! -e "$record" ] && pass 'failed repair invalidates the old record' || fail 'failed repair retained its record'
	if [ "$failing_step" = install ]; then
		assert_not_contains "$LOG" 'yarn tokens:build' 'failed install skips dependent token generation'
	fi
done
reset_calls
refresh
assert_rc 0 'a later successful repair recovers the failed installation'

printf 'install race\n' >"$TREE/frontend/yarn.lock"
reset_calls
FAKE_MUTATE_INPUT=1 refresh
assert_rc 1 'dependency input changes during installation fail refresh'
assert_contains "$T_ERR" 'Dependency inputs changed during install' 'a concurrent source change names its cause'
assert_contains "$LOG" 'start demo_node' 'changed inputs still restore Node on the available dependencies'
[ ! -e "$record" ] && pass 'changed inputs publish no success record' || fail 'changed inputs published a record'
reset_calls
refresh
assert_rc 0 'stable dependency inputs recover on the next repair'

for missing_tmpfs in '' '/run/cache:size=12m'; do
	printf 'tmpfs missing\n' >"$TREE/frontend/yarn.lock"
	reset_calls
	FAKE_TMPFS=$missing_tmpfs refresh
	assert_rc 1 'missing /tmp tmpfs refuses repair'
	assert_contains "$T_ERR" 'Node has no /tmp tmpfs' 'missing /tmp names the cause'
	assert_not_contains "$LOG" 'stop ' 'missing /tmp leaves Node running'
	assert_not_contains "$LOG" 'run --rm' 'missing /tmp never launches an installer'
done

reset_calls
FAKE_TMPFS=$(printf '/tmp:size=96m,mode=1777\n/run/cache:size=12m') refresh
assert_rc 0 'multiple tmpfs mounts with nondefault options are inherited'
assert_eq 2 "$(grep -c -- '--tmpfs /tmp:size=96m,mode=1777 --tmpfs /run/cache:size=12m' "$LOG")" \
	'probe and install use every inspected tmpfs option without a second copy of the size'

for failing_probe in probe-temp probe-modules probe-yarn; do
	record_before_probe=$(cat "$record")
	printf 'probe failure %s\n' "$failing_probe" >"$TREE/frontend/yarn.lock"
	reset_calls
	FAKE_FAIL_STEP=$failing_probe refresh
	assert_rc 1 "$failing_probe refuses repair"
	assert_contains "$T_ERR" 'FAILED: node installer probe' 'probe failure names its step'
	assert_contains "$T_ERR" "fixture $failing_probe failure" 'probe failure includes its actual cause'
	case "$failing_probe" in
	probe-temp) cause='Installer temporary directory is not writable' ;;
	probe-modules) cause='Installer node_modules is not writable' ;;
	probe-yarn) cause='Installer yarn --version failed' ;;
	esac
	assert_contains "$T_ERR" "$cause" 'probe names the unavailable prerequisite'
	assert_not_contains "$LOG" 'stop ' 'probe failure leaves Node running'
	assert_not_contains "$LOG" 'yarn install' 'probe failure leaves dependencies alone'
	assert_file "$record" 'probe failure preserves the previous install record'
	assert_eq "$record_before_probe" "$(cat "$record")" 'probe failure leaves the success record contents unchanged'
done

reset_calls
FAKE_FAIL_STEP=install FAKE_RECOVERY_HEALTH_FAIL=1 refresh
assert_rc 1 'failed repair and unhealthy fallback fail refresh'
assert_contains "$T_ERR" 'fixture install failure' 'recovery failure retains the original repair cause'
assert_contains "$T_ERR" 'FAILED: Node health' 'unhealthy recovery names its health failure'
assert_contains "$T_ERR" 'fixture dev server startup failure' 'unhealthy recovery shows last Node logs'
assert_not_contains "$T_ERR" 'Node runs on old dependencies' 'unhealthy recovery never claims a healthy fallback'
assert_eq 1 "$(grep -c '^start demo_node$' "$LOG")" 'unhealthy recovery starts Node only once'

reset_calls
FAKE_FAIL_STEP=tokens FAKE_START_FAIL=1 refresh
assert_rc 1 'failed repair and failed recovery start fail refresh'
assert_contains "$T_ERR" 'fixture tokens failure' 'a start failure retains the repair cause'
assert_contains "$T_ERR" 'fixture start failure' 'a start failure includes the Docker cause'
assert_contains "$T_ERR" 'Node remains stopped; Node start failed' 'summary names the failed recovery start'
assert_not_contains "$T_ERR" 'make up' 'failed recovery never suggests the start already attempted'
assert_eq 1 "$(grep -c '^start demo_node$' "$LOG")" 'failed recovery attempts to start Node exactly once'
reset_calls
refresh
assert_rc 0 'repair succeeds after the recovery failures'

printf 'pressure during install\n' >"$TREE/frontend/yarn.lock"
reset_calls
BASH_ENV="$fixtures/resource-probes.sh" TEST_RESOURCE_MEMORY='normal 33554432 0' RESOURCE_GATE_MAX_WAIT=0 \
	FAKE_FAIL_STEP=install FAKE_PRESSURE_AFTER_INSTALL=1 refresh
assert_rc 1 'failed installation still fails refresh when resources run low'
assert_contains "$T_ERR" 'fixture install failure' 'low-resource recovery retains the install cause'
assert_contains "$T_ERR" 'Node runs on old dependencies' 'resource admission never prevents service recovery'
assert_eq 1 "$(grep -c '^start demo_node$' "$LOG")" 'low-resource recovery starts Node exactly once'

printf 'health inspection failure\n' >"$TREE/frontend/yarn.lock"
reset_calls
FAKE_HEALTH_INSPECT_FAIL=1 refresh
assert_rc 1 'a failed readiness inspection fails refresh'
assert_contains "$T_ERR" 'fixture health inspection failure' 'readiness inspection cause remains visible'
assert_contains "$T_ERR" 'Node did not become healthy (last state: inspection failed)' 'readiness inspection failure is named'
assert_contains "$T_ERR" 'fixture dev server startup failure' 'readiness inspection failure also includes last Node logs'

reset_calls
FAKE_FAIL_STEP=tokens FAKE_CHANGED=design/tokens.json refresh
assert_rc 1 'a token-only failure fails refresh'
assert_contains "$T_ERR" 'FAILED: tokens:build' 'token-only failure names the step'
assert_contains "$T_ERR" 'fixture tokens failure' 'token-only failure includes the cause'

reset_calls
FAKE_FAIL_STEP=composer FAKE_CHANGED=backend/composer.lock refresh
assert_rc 1 'Composer failure fails refresh'
assert_contains "$T_ERR" 'fixture composer failure' 'Composer cause is shown too'

printf 'dependencies with pending migration\n' >"$TREE/frontend/yarn.lock"
reset_calls
FAKE_FAIL_STEP=migrate FAKE_UPTODATE_RC=1 refresh
assert_rc 1 'migration failure fails refresh'
assert_contains "$T_ERR" 'fixture migration failure' 'migration wrapper cause is shown too'
assert_contains "$T_ERR" 'yarn install + tokens:build Node start Node health' 'migration failure preserves completed Node work'

for failing_step in inspect compare stop start; do
	printf 'new lock for %s\n' "$failing_step" >"$TREE/frontend/yarn.lock"
	reset_calls
	FAKE_FAIL_STEP=$failing_step refresh
	assert_rc 1 "$failing_step failure is visible"
	assert_contains "$T_ERR" "fixture $failing_step failure" "$failing_step diagnostic is retained"
	if [ "$failing_step" != start ]; then
		assert_not_contains "$LOG" 'yarn install' "$failing_step failure never begins an unsafe install"
	fi
done

printf 'health failure lock\n' >"$TREE/frontend/yarn.lock"
reset_calls
FAKE_FAIL_STEP=health refresh
assert_rc 1 'a server that stays starting fails the bounded readiness check'
assert_contains "$T_ERR" 'FAILED: Node health' 'startup failure names the health step'
assert_contains "$T_ERR" 'fixture dev server startup failure' 'startup failure includes the dev server output'
assert_eq 1 "$(grep -c '^start demo_node$' "$LOG")" 'readiness failure never restarts Node a second time'
assert_eq 1 "$(grep -c '^sleep ' "$LOG")" 'the injected probe budget bounds readiness without real sleeps'

rm -f "$record"
reset_calls
TEST_RESOURCE_MEMORY='normal 1 0' RESOURCE_GATE_MAX_WAIT=0 refresh
assert_rc 1 'resource pressure fails refresh'
assert_not_contains "$LOG" 'yarn install' 'resource refusal never starts dependencies'
assert_not_contains "$LOG" 'stop ' 'resource refusal leaves the service running'
assert_contains "$T_ERR" 'available memory below' 'resource refusal remains visible'

reset_calls
FAKE_RUNNING=demo_php refresh
assert_rc 0 'a stack without Node remains supported'
assert_not_contains "$LOG" 'demo_node' 'an absent Node container is never inspected'

reset_calls
FAKE_MODULES='' FAKE_CHANGED='frontend/yarn.lock frontend/package.json design/tokens.json' refresh
assert_rc 0 'a production image without a development volume is left alone'
assert_not_contains "$LOG" 'yarn ' 'production dependencies are supplied by its image'
assert_not_contains "$LOG" 'stop ' 'production Node is never stopped by dependency refresh'

assert_eq 0 "$(count_files "$TMPDIR" 'basic-refresh.*')" 'command-output captures are removed after success and failure'
assert_eq 0 "$(count_files "$TMPDIR" 'basic-installer-temp.*')" 'installer temporary probes are removed on success and failure'
assert_eq 0 "$(count_files "$TREE/frontend/node_modules" '.basic-installer-modules.*')" \
	'installer module probes are removed on success and failure'
finish
