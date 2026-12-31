#!/bin/bash
# Audit needs no vendor/; full lint preserves its stages and admits each one independently.
set -u
. "$(dirname "$0")/lib.sh"
export BASIC_ROOT="$T_DIR/workspace" BACKEND_CALLS="$T_DIR/calls"
export BACKEND_CPU_CALLS="$T_DIR/cpu-calls"
mkdir -p "$BASIC_ROOT/backend" "$T_DIR/stubs"
printf '{}\n' >"$BASIC_ROOT/backend/composer.json"
cat >"$T_DIR/stubs/composer" <<'STUB'
#!/bin/bash
if [ "$1" = audit ]; then
	printf '%s\n' "$PWD" "$@" >"$BACKEND_CALLS"
	exit "${COMPOSER_EXIT:-0}"
fi
stage="${0##*/} $*"
printf '%s\n' "${KUBERNETES_CPU_LIMIT:-unset}" >>"$BACKEND_CPU_CALLS"
printf '%s DB=%s APP_DEBUG=%s\n' "$stage" "${DB:-}" "${APP_DEBUG:-}" >>"$BACKEND_CALLS"
[ "$stage" != "${OVERLOAD_AFTER:-}" ] || : >"$OVERLOAD_FILE"
[ "$stage" != "${FAIL_STAGE:-}" ] || exit 7
STUB
chmod +x "$T_DIR/stubs/composer"
cp "$T_DIR/stubs/composer" "$T_DIR/stubs/php"
export PATH="$T_DIR/stubs:$PATH"
run env CHECK_MODE=audit bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 0 'audit runs without vendor'
assert_eq "$(printf '%s\naudit\n--locked\n--no-interaction' "$(cd "$BASIC_ROOT/backend" && pwd)")" "$(cat "$BACKEND_CALLS")" 'only locked audit runs in backend'
run env CHECK_MODE=audit COMPOSER_EXIT=7 bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 7 'audit preserves Composer findings or failures'
run env CHECK_MODE=full bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 1 'lint still requires vendor'

mkdir -p "$BASIC_ROOT/backend/vendor"
: >"$BASIC_ROOT/backend/vendor/autoload.php"
export OVERLOAD_FILE="$T_DIR/overloaded" RESOURCE_GATE_MAX_WAIT=0
cat >"$T_DIR/probes.sh" <<'SH'
. "$T_ROOT/bin/tests/fixtures/resource-probes.sh"
resource_probe_cpu() {
	if [ -f "$OVERLOAD_FILE" ]; then echo '30 16'; else echo '0 16'; fi
}
SH
export BASH_ENV="$T_DIR/probes.sh"
: >"$BACKEND_CALLS"
run env CHECK_MODE=full bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 0 'healthy full lint completes'
PHP_MEMORY=$(sed -n 's/^memory_limit *= *//p' "$T_ROOT/docker/php/conf.d/app.ini")
export PHP_MEMORY
python3 - "$T_ROOT/backend/composer.json" >"$T_DIR/expected" <<'PYTHON'
import json
import os
import sys
debug = os.environ.get('APP_DEBUG', '')
with open(sys.argv[1]) as source:
    for stage in json.load(source)['scripts']['lint']:
        if stage == '@analyse':
            debug = '1'
        # PHP started here gets the limit of production, whatever the host allows (#3037); Composer passes on its own.
        command = f"php -d memory_limit={os.environ['PHP_MEMORY']} {stage[5:]}" if stage.startswith('@php ') else 'composer ' + stage[1:]
        print(command + ' DB=sqlite APP_DEBUG=' + debug)
PYTHON
assert_eq "$(cat "$T_DIR/expected")" "$(cat "$BACKEND_CALLS")" 'full lint keeps every Composer lint stage, order, arguments and SQLite selection'

assert_eq "php -d memory_limit=$PHP_MEMORY ../bin/check/breaking-migrations.php DB=sqlite APP_DEBUG=" "$(head -n 1 "$T_DIR/expected")" 'the check of breaking migrations comes first (#2095)'
: >"$OVERLOAD_FILE"
: >"$BACKEND_CALLS"
run env CHECK_MODE=full bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 1 'overload before the first stage refuses it'
assert_eq '' "$(cat "$BACKEND_CALLS")" 'and nothing starts'
line=0
while IFS= read -r stage; do
	line=$((line + 1))
	[ "$line" -lt "$(wc -l <"$T_DIR/expected")" ] || break
	: >"$BACKEND_CALLS"
	rm -f "$OVERLOAD_FILE"
	run env CHECK_MODE=full OVERLOAD_AFTER="${stage%% DB=*}" bash "$T_ROOT/bin/check/backend-quality.sh"
	assert_rc 1 "overload after ${stage%% DB=*} refuses the next stage"
	assert_eq "$(head -n "$line" "$T_DIR/expected")" "$(cat "$BACKEND_CALLS")" 'no later lint stage starts after overload'
done <"$T_DIR/expected"
rm -f "$OVERLOAD_FILE"
: >"$BACKEND_CALLS"
run env CHECK_MODE=full FAIL_STAGE='composer analyse' bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 7 'a lint stage failure preserves its exit status'
assert_eq "$(sed '/^composer analyse /q' "$T_DIR/expected")" "$(cat "$BACKEND_CALLS")" 'failed lint stops the remaining stages'
export CPU_CGROUP_ROOT="$T_DIR/cgroup" CPU_PROC_CGROUP="$T_DIR/proc-cgroup"
mkdir -p "$CPU_CGROUP_ROOT"
: >"$CPU_PROC_CGROUP"
printf '200000 100000\n' >"$CPU_CGROUP_ROOT/cpu.max"
: >"$BACKEND_CPU_CALLS"
run env CHECK_MODE=full KUBERNETES_CPU_LIMIT=12 bash "$T_ROOT/bin/check/backend-quality.sh"
assert_rc 0 'limited quality jobs retain every lint stage'
assert_eq "$(grep -c . "$T_DIR/expected")" "$(grep -c '^2$' "$BACKEND_CPU_CALLS")" 'all quality stages inherit the quota ceiling'
finish
