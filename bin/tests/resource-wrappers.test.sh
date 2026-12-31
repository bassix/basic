#!/bin/bash
# Exercise admission at browser/build entry points using command stubs only; no server, Docker or network.
. "$(dirname "$0")/lib.sh"
export GITEA_ENV_ONLY=1
export BASIC_ROOT="$T_DIR/project" WRAPPER_CALLS="$T_DIR/calls"
mkdir -p "$BASIC_ROOT/frontend/node_modules" "$T_DIR/stubs"
printf '{"scripts":{"e2e":"playwright test"}}\n' >"$BASIC_ROOT/frontend/package.json"
for tool in curl docker corepack; do
	cat >"$T_DIR/stubs/$tool" <<'SH'
#!/bin/bash
printf '%s %s\n' "${0##*/}" "$*" >>"$WRAPPER_CALLS"
exit 0
SH
	chmod +x "$T_DIR/stubs/$tool"
done
export PATH="$T_DIR/stubs:$PATH"
TEST_RESOURCE_CPU='24 16' RESOURCE_GATE_MAX_WAIT=0 run bash "$T_ROOT/bin/e2e.sh"
assert_rc 1 'E2E refuses Yarn while overloaded'
assert_contains "$T_ERR" 'resource gate timed out' 'E2E reports the admission failure'
assert_not_contains "$WRAPPER_CALLS" corepack 'E2E never starts the browser command after failed admission'
run bash "$T_ROOT/bin/e2e.sh" --shard=2/2
assert_rc 0 'healthy E2E dispatches to the command stub'
assert_contains "$WRAPPER_CALLS" 'corepack yarn e2e --shard=2/2' 'E2E arguments survive admission'

: >"$WRAPPER_CALLS"
TEST_RESOURCE_CPU='24 16' RESOURCE_GATE_MAX_WAIT=0 run bash "$T_ROOT/bin/e2e-visual.sh"
assert_rc 1 'Visual refuses its container while overloaded'
assert_not_contains "$WRAPPER_CALLS" 'docker run' 'Visual does not start a container after failed admission'
run bash "$T_ROOT/bin/e2e-visual.sh" --grep header
assert_rc 0 'healthy Visual dispatches to the Docker stub'
assert_contains "$WRAPPER_CALLS" 'bash bin/e2e-visual.sh --grep header' 'Visual arguments survive admission'

echo '== Visual in a build-out (.starter.lock under BASIC_ROOT, #1913)'
printf '{}\n' >"$BASIC_ROOT/.starter.lock"
: >"$WRAPPER_CALLS"
run bash "$T_ROOT/bin/e2e-visual.sh"
assert_rc 0 'a build-out without baselines skips green'
assert_contains "$T_OUT" 'skipped (green)' 'the skip says so'
assert_not_contains "$WRAPPER_CALLS" 'docker run' 'the skip starts no container'
run bash "$T_ROOT/bin/e2e-visual.sh" --update-snapshots
assert_rc 0 'a build-out refreshes its baselines'
assert_contains "$WRAPPER_CALLS" 'docker run' '--update-snapshots starts the container'
: >"$WRAPPER_CALLS"
mkdir -p "$BASIC_ROOT/frontend/e2e" "$BASIC_ROOT/frontend/libs/project/e2e/visual/__screenshots__"
: >"$BASIC_ROOT/frontend/libs/project/e2e/visual/__screenshots__/a.png"
TEST_RESOURCE_CPU='24 16' RESOURCE_GATE_MAX_WAIT=0 run bash "$T_ROOT/bin/e2e-visual.sh"
assert_rc 1 'a build-out with baselines passes through the gate'
assert_not_contains "$WRAPPER_CALLS" 'docker run' 'a refused gate starts no container'
rm -rf "$BASIC_ROOT/.starter.lock" "$BASIC_ROOT/frontend/libs" "$BASIC_ROOT/frontend/e2e"
: >"$WRAPPER_CALLS"

echo '== Visual forwards only gate configuration across the container boundary'
cat >"$T_DIR/inner-probes.sh" <<'SH'
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
resource_probe_cpu() { echo '30 16'; }
for name in RESOURCE_GATE_DISABLED RESOURCE_GATE_LOAD_PER_CORE RESOURCE_GATE_MIN_MEMORY_GB \
	RESOURCE_GATE_MIN_DISK_GB RESOURCE_GATE_MAX_WAIT RESOURCE_GATE_POLL RESOURCE_GATE_SWAP_SAMPLE \
	RESOURCE_GATE_WORKTREES_WARN AI_CODEX_LOCK_SLOTS; do
	printf 'inner %s=%s\n' "$name" "${!name}" >>"$WRAPPER_CALLS"
done
printf 'inner unlisted=%s\n' "${RESOURCE_GATE_UNLISTED-unset}" >>"$WRAPPER_CALLS"
SH
export INNER_PROBES="$T_DIR/inner-probes.sh"
cat >"$T_DIR/stubs/docker" <<'SH'
#!/bin/bash
[ "$1" != info ] || exit 0
[ "$1" = run ] || exit 2
shift
inner_env=()
while [ "$#" -gt 0 ]; do
	case "$1" in
	-e)
		setting=$2
		case "$setting" in
		*=*) inner_env+=("$setting") ;;
		*) if value=$(printenv "$setting"); then inner_env+=("$setting=$value"); fi ;;
		esac
		shift 2
		;;
	-v | -w) shift 2 ;;
	--*) shift ;;
	*) shift; break ;; # The pinned image is followed by the inner command.
	esac
done
[ "$1 $2" = 'bash bin/e2e-visual.sh' ] || exit 2
shift 2
# Model Docker's environment isolation. Only the deterministic probes and command receipt are test plumbing.
exec env -i PATH="$PATH" T_ROOT="$T_ROOT" BASIC_ROOT="$BASIC_ROOT" \
	BASH_ENV="$INNER_PROBES" WRAPPER_CALLS="$WRAPPER_CALLS" \
	${inner_env[@]+"${inner_env[@]}"} bash "$T_ROOT/bin/e2e-visual.sh" "$@"
SH
cat >"$T_DIR/stubs/corepack" <<'SH'
#!/bin/bash
printf 'corepack %s\n' "$*" >>"$WRAPPER_CALLS"
# Stop before the inner wrapper can build or start servers.
[ "$*" != 'yarn install --immutable' ] || exit 23
exit "${PROFILE_TOKEN_RC:-0}"
SH
: >"$WRAPPER_CALLS"
RESOURCE_GATE_DISABLED=1 RESOURCE_GATE_POLL=invalid TEST_RESOURCE_CPU='30 16' run bash "$T_ROOT/bin/e2e-visual.sh"
assert_rc 23 'disabled inner admission reaches the dependency stub even with overload and invalid settings'
assert_contains "$WRAPPER_CALLS" 'inner RESOURCE_GATE_DISABLED=1' 'the emergency switch reaches the real inner wrapper'
assert_contains "$WRAPPER_CALLS" 'corepack yarn install --immutable' 'disabled inner admission starts the requested command'
assert_eq '' "$(cat "$T_ERR")" 'disabled inner admission emits no gate warnings or errors'

: >"$WRAPPER_CALLS"
RESOURCE_GATE_DISABLED=0 RESOURCE_GATE_LOAD_PER_CORE=2 RESOURCE_GATE_MIN_MEMORY_GB=20 \
	RESOURCE_GATE_MIN_DISK_GB=80 RESOURCE_GATE_MAX_WAIT=0 RESOURCE_GATE_POLL=3 RESOURCE_GATE_SWAP_SAMPLE=2 \
	RESOURCE_GATE_WORKTREES_WARN=41 AI_CODEX_LOCK_SLOTS=7 RESOURCE_GATE_UNLISTED=canary \
	run bash "$T_ROOT/bin/e2e-visual.sh"
assert_rc 23 'the inner gate admits load above the default threshold with the forwarded override'
for setting in RESOURCE_GATE_DISABLED=0 RESOURCE_GATE_LOAD_PER_CORE=2 RESOURCE_GATE_MIN_MEMORY_GB=20 \
	RESOURCE_GATE_MIN_DISK_GB=80 RESOURCE_GATE_MAX_WAIT=0 RESOURCE_GATE_POLL=3 RESOURCE_GATE_SWAP_SAMPLE=2 \
	RESOURCE_GATE_WORKTREES_WARN=41 AI_CODEX_LOCK_SLOTS=7; do
	assert_contains "$WRAPPER_CALLS" "inner $setting" "$setting survives the container boundary"
done
assert_contains "$WRAPPER_CALLS" 'inner unlisted=unset' 'an unlisted gate variable is not forwarded'

echo '== the emergency switch reaches the wrapped command'
RESOURCE_GATE_DISABLED=1 RESOURCE_GATE_POLL=invalid TEST_RESOURCE_CPU='30 16' run bash "$T_ROOT/bin/resource-gate.sh" emergency -- corepack yarn test
assert_rc 0 'the emergency brake bypasses admission at the executable wrapper'
assert_contains "$WRAPPER_CALLS" 'corepack yarn test' 'disabled admission executes the requested command'
assert_eq '' "$(cat "$T_ERR")" 'disabled admission emits no probe or threshold errors'

echo '== conformance records failed admission without running the step'
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
eval "$(sed -n '/^step() {/,/^}/p' "$T_ROOT/bin/build-out-conformance.sh")"
OUT="$BASIC_ROOT" LOGS="$T_DIR/logs" failed=0
names=() results=() secs=()
mkdir -p "$LOGS"
TEST_RESOURCE_CPU='24 16' RESOURCE_GATE_MAX_WAIT=0 run step build-public corepack yarn build:public
assert_eq 1 "$failed" 'conformance records the blocked step as red'
assert_contains "$LOGS/build-public.log" 'resource gate timed out' 'conformance keeps the resource reason in the step log'
assert_not_contains "$WRAPPER_CALLS" 'corepack yarn build:public' 'blocked conformance step does not invoke the build'
run step build-public corepack yarn build:public
assert_contains "$WRAPPER_CALLS" 'corepack yarn build:public' 'healthy conformance runs the build stub'

echo '== the conformance profile loads admission in its child shell'
mkdir -p "$OUT/bin/lib"
cp "$T_ROOT/bin/resource-gate.sh" "$OUT/bin/"
cat >"$OUT/bin/lib/resource-gate.sh" <<'SH'
resource_gate() {
	printf 'profile gate %s\n' "$*" >>"$WRAPPER_CALLS"
	[ "${PROFILE_GATE_REFUSE:-0}" != 1 ]
}
SH
profile() {
	set -e
	# Exercise the production token command, including its standalone gate dependency.
	local token_step
	token_step=$(sed -n '/^profile() {/,/^}/p' "$T_ROOT/bin/build-out-conformance.sh" | sed -n '/"Conformance tokens"/p')
	eval "$token_step"
}
customise_contact() { :; }
conformance_profile() (
	# The normal test BASH_ENV loads the gate and would hide the missing child-shell dependency.
	unset BASH_ENV
	failed=0
	eval "$(sed -n '/^step profile /p' "$T_ROOT/bin/build-out-conformance.sh")"
	[ "$failed" -eq 0 ]
)
: >"$WRAPPER_CALLS"
run conformance_profile
assert_rc 0 'the real profile invocation supplies the gate to a fresh Bash child'
assert_contains "$WRAPPER_CALLS" 'profile gate Conformance tokens' 'the profile loads its own gate dependency'
assert_contains "$WRAPPER_CALLS" 'corepack yarn tokens:build' 'admitted profile reaches token generation'

: >"$WRAPPER_CALLS"
PROFILE_GATE_REFUSE=1 run conformance_profile
assert_rc 1 'nested admission failure records the profile as red'
assert_contains "$WRAPPER_CALLS" 'profile gate Conformance tokens' 'nested profile admission is checked'
assert_not_contains "$WRAPPER_CALLS" 'corepack yarn tokens:build' 'refused profile cannot start token generation'

: >"$WRAPPER_CALLS"
PROFILE_TOKEN_RC=23 run conformance_profile
assert_rc 1 'token build failure records the profile as red'
assert_contains "$WRAPPER_CALLS" 'profile gate Conformance tokens' 'the failing token build passes admission first'
assert_contains "$WRAPPER_CALLS" 'corepack yarn tokens:build' 'the profile observes the token command failure'

echo '== container startup remains independent of admission'
export OVERLOAD_FILE="$T_DIR/overloaded" RESOURCE_GATE_MAX_WAIT=0
cat >"$T_DIR/step-probes.sh" <<'SH'
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
resource_probe_cpu() {
	if [ -f "$OVERLOAD_FILE" ]; then echo '30 16'; else echo '0 16'; fi
}
SH
export BASH_ENV="$T_DIR/step-probes.sh"
# Resolve the real public package script. Stub the token build and Angular programs.
cp "$T_ROOT/frontend/package.json" "$BASIC_ROOT/frontend/"
mkdir -p "$BASIC_ROOT/bin/lib"
cp "$T_ROOT/bin/lib/cpu-count.sh" "$BASIC_ROOT/bin/lib/"
cat >"$T_DIR/stubs/yarn" <<'PYTHON'
#!/usr/bin/env python3
import json
import os
from pathlib import Path
import shlex
import subprocess
import sys
scripts = json.loads(Path('package.json').read_text())['scripts']
args = sys.argv[1:]
if args[0] in scripts and args[0] != 'tokens:build':
    sys.exit(subprocess.call(scripts[args[0]] + ' ' + shlex.join(args[1:]), shell=True, executable='/bin/bash'))
with open(os.environ['WRAPPER_CALLS'], 'a') as output:
    output.write('yarn ' + ' '.join(args) + '\n')
PYTHON
printf '%s\n' '{"projects":{"admin":{}}}' >"$BASIC_ROOT/frontend/angular.json"
chmod +x "$T_DIR/stubs/yarn"
cat >"$T_DIR/stubs/ng" <<'SH'
#!/bin/bash
printf 'ng %s\n' "$*" >>"$WRAPPER_CALLS"
if [ "$2" = public ]; then
	# Wait for the independent admin watcher receipt before the public stub exits.
	for ((attempt = 0; attempt < 50; attempt++)); do
		grep -q 'ng serve admin' "$WRAPPER_CALLS" && exit 0
		sleep 0.1
	done
	exit 1
fi
SH
chmod +x "$T_DIR/stubs/ng"
: >"$OVERLOAD_FILE"
: >"$WRAPPER_CALLS"
run bash -c 'cd "$BASIC_ROOT/frontend" && sh "$T_ROOT/docker/node/start-dev.sh"'
assert_rc 0 'container startup succeeds even while the host is overloaded'
assert_contains "$WRAPPER_CALLS" 'ng serve admin' 'container admin startup bypasses admission by design'
assert_contains "$WRAPPER_CALLS" 'ng serve public' 'the package script cannot gate container public startup'
assert_not_contains "$T_ERR" 'resource gate' 'container startup never calls admission'
rm -f "$OVERLOAD_FILE"
echo '== the host wrapper admits compilation before starting containers'
. "$BASH_ENV"
dc() {
	printf 'compose %s\n' "$*" >>"$WRAPPER_CALLS"
	case "$*" in *'node yarn install'*) : >"$OVERLOAD_FILE" ;; esac
}
dev_admission() (
	local DOCKER_MODE=dev
	# Exercise build, dependency installs and up without setup, environment files or Docker.
	eval "$(sed -n '/^resource_gate "Compose build"/,/^services=/p' "$T_ROOT/bin/docker-up.sh" | sed '$d')"
)
: >"$WRAPPER_CALLS"
run dev_admission
assert_rc 1 'overload after dependency installation prevents container compilation'
assert_contains "$WRAPPER_CALLS" 'node yarn install --immutable' 'dependencies finish before the final admission'
assert_contains "$T_ERR" 'Compose development compilation' 'the host wrapper explains compilation admission'
assert_not_contains "$WRAPPER_CALLS" 'up -d' 'no container starts after failed compilation admission'
rm -f "$OVERLOAD_FILE"
echo '== native compilation starts are separately admitted'
. "$BASH_ENV"
native_start() {
	printf '%s\n' "$1" >>"$WRAPPER_CALLS"
	: >"$OVERLOAD_FILE"
}
# Walk only the startup block with native_start stubbed, without env loading or a server.
native_compile() (
	local PROJECT_DIR=$BASIC_ROOT PUBLIC_PORT=10242 ADMIN_PORT=10253 admin=1
	eval "$(sed -n '/^resource_gate "Native public compilation"/,/^fi$/p' "$T_ROOT/bin/dev-native.sh")"
)
rm -f "$OVERLOAD_FILE"
: >"$WRAPPER_CALLS"
run bash -c '. "$BASH_ENV"; resource_gate "Native public compilation"' # Healthy baseline for the entry gate.
assert_rc 0 'healthy native compilation is admitted'
run native_compile
assert_rc 1 'native admin compilation waits when public startup introduces overload'
assert_contains "$WRAPPER_CALLS" public 'native public startup ran through the stub'
assert_not_contains "$WRAPPER_CALLS" admin 'native admin startup never bypasses admission'

echo '== Codex resamples after waiting for host capacity'
codex_lock_acquire() { :; }
codex_lock_lane() {
	# Contention clears only after another workload has overloaded the host.
	printf 'host admitted\n' >>"$WRAPPER_CALLS"
	: >"$OVERLOAD_FILE"
}
die() { printf '%s\n' "$*" >&2; exit 1; }
codex_admission() (
	local role=develop cwd=$BASIC_ROOT CODEX_HOST_LOCK=host
	unset AI_CODEX_LOCK_HELD
	# Exercise the real admission sequence without the worker's journal or Git setup.
	eval "$(sed -n '/^[[:blank:]]codex_lock_acquire "\$role"/,/^[[:blank:]]mkdir -p "\$WORK_BASE"/p' "$T_ROOT/bin/ai-codex.sh" | sed '$d')"
	printf 'codex started\n' >>"$WRAPPER_CALLS"
)
rm -f "$OVERLOAD_FILE"
: >"$WRAPPER_CALLS"
run codex_admission
assert_rc 1 'resource overload after host admission refuses Codex'
assert_contains "$WRAPPER_CALLS" 'host admitted' 'the initial resource check passed before host contention cleared'
assert_contains "$T_ERR" 'after host admission' 'the final resource sample rejects the overloaded host'
assert_not_contains "$WRAPPER_CALLS" 'codex started' 'Codex remains unstarted after waiting for host capacity'
finish
