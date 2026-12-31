#!/bin/bash
# Check argument boundaries, dependency installation and failure propagation without running Yarn.
set -u
. "$(dirname "$0")/lib.sh"
export BASIC_ROOT="$T_DIR/workspace" FRONTEND_CALLS="$T_DIR/calls"
export FRONTEND_CPU_CALLS="$T_DIR/cpu-calls"
mkdir -p "$BASIC_ROOT/frontend" "$T_DIR/stubs"
printf '{}\n' >"$BASIC_ROOT/frontend/package.json"
cat >"$T_DIR/stubs/corepack" <<'SH'
#!/bin/bash
printf '%s\n' "$PWD" "$@" >>"$FRONTEND_CALLS"
printf '%s %s\n' "${NG_BUILD_MAX_WORKERS:-unset}" "${BIOME_THREADS:-unset}" >>"$FRONTEND_CPU_CALLS"
if [ "$*" = 'yarn tsc -p tsconfig.spec.json --noEmit' ]; then
  exit "${SPEC_EXIT:-0}"
fi
if [ "${2:-}" = install ]; then
  exit "${INSTALL_EXIT:-0}"
fi
if [ "${2:-}" = build:public ] && [ "${BUILD_OVERLOAD:-0}" = 1 ]; then
  : >"$OVERLOAD_FILE"
fi
if [ "${2:-}" = run ] && [ "${3:-}" = "${CHECK_OVERLOAD_AFTER:-never}" ]; then
  : >"$OVERLOAD_FILE"
fi
if [ "${2:-}" = run ] && [ "${3:-}" = "${CHECK_FAIL_AT:-never}" ]; then
  exit 9
fi
exit "${SCRIPT_EXIT:-0}"
SH
chmod +x "$T_DIR/stubs/corepack"
export PATH="$T_DIR/stubs:$PATH"
run bash "$T_ROOT/bin/frontend.sh"
assert_rc 1 'missing script is rejected'
run bash "$T_ROOT/bin/frontend.sh" lint '--argument with spaces'
assert_rc 0 'missing dependencies are installed before running the script'
assert_contains "$FRONTEND_CALLS" "$(cd "$BASIC_ROOT/frontend" && pwd)" 'Yarn runs in frontend'
assert_contains "$FRONTEND_CALLS" install 'install requested'
assert_contains "$FRONTEND_CALLS" --immutable 'install is immutable'
assert_contains "$FRONTEND_CALLS" '--argument with spaces' 'argument stays intact'
assert_contains "$FRONTEND_CALLS" run 'wrapper runs package scripts'
: >"$FRONTEND_CALLS"
mkdir -p "$BASIC_ROOT/frontend/node_modules"
run env SCRIPT_EXIT=7 bash "$T_ROOT/bin/frontend.sh" lint:styles
assert_rc 7 'script failure is propagated'
assert_not_contains "$FRONTEND_CALLS" install 'existing dependencies need no install'
rm -r "$BASIC_ROOT/frontend/node_modules"
run env INSTALL_EXIT=9 bash "$T_ROOT/bin/frontend.sh" test
assert_rc 1 'failed install stops the wrapper'
assert_not_contains "$T_OUT" 'SKIP' 'wrapper does not silently skip'
echo '== overload refuses dependency installation and the requested script'
: >"$FRONTEND_CALLS"
TEST_RESOURCE_CPU='24 16' RESOURCE_GATE_MAX_WAIT=0 run bash "$T_ROOT/bin/frontend.sh" test
assert_rc 1 'an overloaded machine cannot start Yarn'
assert_eq '' "$(cat "$FRONTEND_CALLS")" 'neither dependency install nor the script is invoked'
assert_contains "$T_ERR" 'resource gate timed out' 'the wrapper exposes the resource failure'
echo '== unavailable probes admit Yarn and preserve its exit status'
: >"$FRONTEND_CALLS"
mkdir -p "$BASIC_ROOT/frontend/node_modules"
TEST_RESOURCE_CPU=invalid SCRIPT_EXIT=7 run bash "$T_ROOT/bin/frontend.sh" test
assert_rc 7 'a malformed probe does not replace the requested command exit status'
assert_contains "$FRONTEND_CALLS" test 'Yarn runs after unavailable resource metrics'
assert_eq 1 "$(grep -c '^WARNING: resource gate' "$T_ERR")" 'the wrapper emits one probe warning'

echo '== aggregate builds admit public and admin separately'
export OVERLOAD_FILE="$T_DIR/overloaded" RESOURCE_GATE_MAX_WAIT=0
cat >"$T_DIR/probes.sh" <<'SH'
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
resource_probe_cpu() {
	if [ -f "$OVERLOAD_FILE" ]; then echo '30 16'; else echo '0 16'; fi
}
SH
export BASH_ENV="$T_DIR/probes.sh"
: >"$FRONTEND_CALLS"
run bash "$T_ROOT/bin/frontend.sh" build '--argument with spaces'
assert_rc 0 'healthy aggregate builds complete'
frontend_workspace=$(cd "$BASIC_ROOT/frontend" && pwd)
assert_eq "$(printf '%s\nyarn\nbuild:public\n%s\nyarn\nbuild:admin\n--argument with spaces' "$frontend_workspace" "$frontend_workspace")" \
	"$(cat "$FRONTEND_CALLS")" 'run build expands in order and appends intact arguments only to admin'
for invocation in 'yarn_run build' 'yarn_run run build'; do
	: >"$FRONTEND_CALLS"
	rm -f "$OVERLOAD_FILE"
	run env BUILD_OVERLOAD=1 bash -c '. "$T_ROOT/bin/lib/frontend.sh"; '"$invocation"
	assert_rc 1 "$invocation refuses admin when public introduces overload"
	assert_contains "$FRONTEND_CALLS" build:public 'the public build ran before overload'
	assert_not_contains "$FRONTEND_CALLS" build:admin 'the admin build never starts after failed admission'
	assert_contains "$T_ERR" 'Yarn build:admin' 'the timeout names the blocked admin stage'
done
rm -f "$OVERLOAD_FILE"
: >"$FRONTEND_CALLS"
run env SCRIPT_EXIT=7 bash "$T_ROOT/bin/frontend.sh" build
assert_rc 7 'public build failure preserves its exit status'
assert_not_contains "$FRONTEND_CALLS" build:admin 'public build failure stops admin'

echo '== aggregate checks preserve order, arguments, admission and failure propagation'
rm -f "$OVERLOAD_FILE"
: >"$FRONTEND_CALLS"
run bash "$T_ROOT/bin/frontend.sh" check '--argument with spaces'
assert_rc 0 'healthy aggregate checks complete'
expected=''
for stage in format:check typecheck:e2e lint lint:styles test; do
	expected="${expected}$(printf '%s\nyarn\nrun\n%s' "$frontend_workspace" "$stage")"$'\n'
done
assert_eq "${expected}--argument with spaces" "$(cat "$FRONTEND_CALLS")" 'check expands in package order and appends intact arguments only to test'
for invocation in 'yarn_run check' 'yarn_run run check'; do
	for stage in format:check typecheck:e2e lint lint:styles; do
		: >"$FRONTEND_CALLS"
		rm -f "$OVERLOAD_FILE"
		run env CHECK_OVERLOAD_AFTER="$stage" bash -c '. "$T_ROOT/bin/lib/frontend.sh"; '"$invocation"
		assert_rc 1 "$invocation stops after $stage overloads the host"
		assert_contains "$FRONTEND_CALLS" "$stage" 'the admitted stage ran before overload'
		assert_eq 0 "$(awk '$0 == "test" {n++} END {print n+0}' "$FRONTEND_CALLS")" 'Jest never starts after failed admission'
	done
done
rm -f "$OVERLOAD_FILE"
for stage in format:check typecheck:e2e lint lint:styles; do
	: >"$FRONTEND_CALLS"
	run env CHECK_FAIL_AT="$stage" bash "$T_ROOT/bin/frontend.sh" check
	assert_rc 9 "$stage failure preserves its exit status"
	assert_eq 0 "$(awk '$0 == "test" {n++} END {print n+0}' "$FRONTEND_CALLS")" 'a failed check stops later stages'
done
export CPU_CGROUP_ROOT="$T_DIR/cgroup" CPU_PROC_CGROUP="$T_DIR/proc-cgroup"
mkdir -p "$CPU_CGROUP_ROOT"
: >"$CPU_PROC_CGROUP"
printf '200000 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
: >"$FRONTEND_CPU_CALLS"
run env NG_BUILD_MAX_WORKERS=12 BIOME_THREADS=12 bash "$T_ROOT/bin/frontend.sh" build
assert_rc 0 'limited builds keep the existing wrapper behavior'
assert_eq "$(printf '2 2\n2 2')" "$(cat "$FRONTEND_CPU_CALLS")" 'both Angular builds inherit the quota ceiling'
echo '== frontend quality checks the Jest specs once and reports compiler failures'
: >"$FRONTEND_CALLS"
run env CHECK_MODE=full SPEC_EXIT=2 bash "$T_ROOT/bin/check/frontend-quality.sh"
assert_rc 1 'a failed spec type check fails frontend quality'
assert_eq 1 "$(grep -cx 'tsconfig.spec.json' "$FRONTEND_CALLS")" 'the spec project runs once'
finish
