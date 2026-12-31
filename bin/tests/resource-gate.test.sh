#!/bin/bash
# Native probe contracts and admission decisions, with no dependence on host load or sleeping.
. "$(dirname "$0")/lib.sh"
unset RESOURCE_GATE_LOADED
. "$T_ROOT/bin/lib/resource-gate.sh"

echo '== native macOS and Linux probes'
mkdir -p "$T_DIR/probes"
export PROBE_OS=Darwin PROBE_DIR="$T_DIR" REAL_AWK
REAL_AWK=$(command -v awk)
for probe in uname sysctl vm_stat getconf df ps git awk; do
	cat >"$T_DIR/probes/$probe" <<'SH'
#!/bin/bash
case "${0##*/}" in
uname) printf '%s\n' "$PROBE_OS" ;;
sysctl)
	case "$*" in
	'-n vm.loadavg hw.logicalcpu') printf '{ 24.00 12.00 6.00 }16\n' ;;
	'-n vm.loadavg') [ "${PROBE_CPU_FAIL:-}" != load ] || exit 1; printf '{ 24.00 12.00 6.00 }' ;;
	'-n hw.logicalcpu') [ "${PROBE_CPU_FAIL:-}" != cores ] || exit 1; printf '16\n' ;;
	'-n kern.memorystatus_level') [ "${PROBE_LEVEL_FAIL:-0}" = 0 ] || exit 1; printf '%s\n' "${PROBE_LEVEL:-unknown}" ;;
	'-n hw.memsize') printf '%s\n' "${PROBE_TOTAL:-68719476736}" ;;
	'-n kern.memorystatus_vm_pressure_level') [ "${PROBE_PRESSURE_FAIL:-0}" = 0 ] || exit 1; printf '%s\n' "${PROBE_PRESSURE:-1}" ;;
	*) exit 1 ;;
	esac ;;
vm_stat)
	[ "${PROBE_VM_FAIL:-0}" = 0 ] || exit 1
	if [ "${PROBE_GROW_SWAP:-0}" = 1 ]; then
		counter=$(cat "$PROBE_DIR/swap-counter" 2>/dev/null || echo 10)
		counter=$((counter + 1))
		printf '%s\n' "$counter" >"$PROBE_DIR/swap-counter"
		sed "s/10\./$counter./" "$PROBE_DIR/vm-stat"
		exit 0
	fi
	if [ "${PROBE_BAD_VM:-0}" = 1 ]; then sed 's/262144/invalid/' "$PROBE_DIR/vm-stat"
	else cat "$PROBE_DIR/vm-stat"; fi ;;
getconf) case "$1" in PAGESIZE) echo 4096 ;; _NPROCESSORS_ONLN) echo 16 ;; *) exit 1 ;; esac ;;
df) printf 'Filesystem 1024-blocks Used Available Capacity Mounted on\n/dev/test 104857600 52428800 52428800 50%% /\n'; exit "${PROBE_DF_STATUS:-0}" ;;
ps) [ "${PROBE_PS_FAIL:-0}" = 0 ] || exit 1; cat "$PROBE_DIR/processes" ;;
git) [ "${PROBE_GIT_FAIL:-0}" = 0 ] || exit 1; printf 'worktree /one\n\nworktree /two with spaces\n' ;;
awk)
	args=()
	for arg in "$@"; do
		case "$arg" in
		/proc/self/cgroup) arg="$PROBE_DIR/self-cgroup" ;;
		/proc/*) arg="$PROBE_DIR/${arg##*/}" ;;
		/sys/fs/cgroup/*) arg="$PROBE_DIR/cgroup/${arg##*/}" ;;
		esac
		args+=("$arg")
	done
	exec "$REAL_AWK" "${args[@]}" ;;
esac
SH
	chmod +x "$T_DIR/probes/$probe"
done
cat >"$T_DIR/vm-stat" <<'DATA'
Mach Virtual Memory Statistics: (page size of 16384 bytes)
Pages free:                              262144.
Pages inactive:                          131072.
Pages speculative:                       131072.
Swapouts:                                   10.
DATA
printf '24.00 12.00 6.00 1/100 100\n' >"$T_DIR/loadavg"
printf 'MemTotal: 16777216 kB\nMemAvailable: 8388608 kB\n' >"$T_DIR/meminfo"
printf 'pswpin 5\npswpout 100\n' >"$T_DIR/vmstat"
: >"$T_DIR/self-cgroup"
cat >"$T_DIR/processes" <<'DATA'
/usr/bin/codex /usr/bin/codex exec --sandbox read-only
/other/project/codex /other/project/codex exec task
codex codex app-server
node node /bin/codex exec task
bash bash -c echo codex exec
DATA
PATH="$T_DIR/probes:$PATH"
assert_eq '24.00 16' "$(resource_probe_cpu)" 'macOS uses one-minute load and logical cores'
for query in load cores; do
	PROBE_CPU_FAIL=$query run resource_probe_cpu
	assert_rc 1 "a failed macOS $query query fails the CPU probe"
	assert_eq '' "$(cat "$T_OUT")" "a failed macOS $query query emits no CPU metrics"
done
assert_eq 'normal 8388608 160' "$(resource_probe_memory)" 'macOS accounts for page size and reclaimable pages'
# One kernel percentage, not an addition of overlapping VM queues/compressor.
PROBE_LEVEL=51 run resource_probe_memory
assert_eq 'normal 34225520 160' "$(cat "$T_OUT")" 'kernel headroom matches memory_pressure on a 64 GiB Mac'
PROBE_LEVEL=0 run resource_probe_memory
assert_eq 'normal 0 160' "$(cat "$T_OUT")" 'zero kernel headroom never falls back to a larger estimate'
PROBE_LEVEL=100 PROBE_TOTAL=17179869184 run resource_probe_memory
assert_eq 'normal 16777216 160' "$(cat "$T_OUT")" 'kernel headroom uses actual hardware memory'
for level in unknown -1 101 1.5 $'51\n52'; do
	PROBE_LEVEL="$level" run resource_probe_memory
	assert_eq 'normal 8388608 160' "$(cat "$T_OUT")" 'invalid kernel estimate falls back to validated VM counters'
done
PROBE_LEVEL=51 PROBE_LEVEL_FAIL=1 run resource_probe_memory
assert_eq 'normal 8388608 160' "$(cat "$T_OUT")" 'unsupported kernel estimate retains the VM fallback'
PROBE_LEVEL=51 PROBE_TOTAL=invalid run resource_probe_memory
assert_eq 'normal 8388608 160' "$(cat "$T_OUT")" 'invalid physical memory cannot inflate headroom'
PROBE_LEVEL=51 PROBE_VM_FAIL=1 run resource_probe_memory
assert_eq 'normal 34225520 unknown' "$(cat "$T_OUT")" 'kernel headroom survives missing vm_stat but does not invent swap'
PROBE_LEVEL=51 PROBE_BAD_VM=1 run resource_probe_memory
assert_eq 'normal 34225520 160' "$(cat "$T_OUT")" 'malformed VM queues cannot overwrite valid kernel headroom'
PROBE_LEVEL=51 PROBE_PRESSURE=4 RESOURCE_GATE_LOAD_PER_CORE=2 RESOURCE_GATE_MAX_WAIT=0 run resource_gate native
assert_rc 1 'critical pressure blocks even with high kernel headroom'
PROBE_LEVEL=51 PROBE_GROW_SWAP=1 RESOURCE_GATE_LOAD_PER_CORE=2 RESOURCE_GATE_MAX_WAIT=0 run resource_gate native
assert_rc 1 'kernel headroom cannot bypass growing swap'
PROBE_BAD_VM=1 run resource_probe_memory
assert_eq 'normal unknown 160' "$(cat "$T_OUT")" 'malformed macOS page counts preserve pressure and swap'
PROBE_PRESSURE=2 run resource_probe_memory
assert_contains "$T_OUT" 'warn 8388608 160' 'macOS pressure warning is preserved'
PROBE_PRESSURE=4 run resource_probe_memory
assert_contains "$T_OUT" 'critical 8388608 160' 'macOS critical pressure is preserved'
PROBE_PRESSURE=9 run resource_probe_memory
assert_eq 'unknown 8388608 160' "$(cat "$T_OUT")" 'unknown pressure preserves independent memory and swap metrics'
PROBE_PRESSURE=9 RESOURCE_GATE_LOAD_PER_CORE=2 run resource_gate native
assert_rc 0 'an unsupported native pressure probe admits the command'
assert_eq 1 "$(wc -l <"$T_ERR" | tr -d ' ')" 'an unsupported native probe emits one warning line'
cp "$T_DIR/vm-stat" "$T_DIR/vm-stat-original"
sed 's/262144/1/; s/131072/1/g' "$T_DIR/vm-stat-original" >"$T_DIR/vm-stat"
for failure in 'PROBE_PRESSURE=9' 'PROBE_PRESSURE_FAIL=1'; do
	case "$failure" in
	PROBE_PRESSURE=9) PROBE_PRESSURE=9 RESOURCE_GATE_LOAD_PER_CORE=2 RESOURCE_GATE_MAX_WAIT=0 run resource_gate native ;;
	*) PROBE_PRESSURE_FAIL=1 RESOURCE_GATE_LOAD_PER_CORE=2 RESOURCE_GATE_MAX_WAIT=0 run resource_gate native ;;
	esac
	assert_rc 1 'failed pressure cannot bypass a valid low-memory limit'
	assert_contains "$T_ERR" 'available memory below 8 GB' 'remaining memory limit explains refusal'
	assert_contains "$T_ERR" 'pressure probe unavailable' 'only pressure is reported unavailable'
done
cp "$T_DIR/vm-stat-original" "$T_DIR/vm-stat"
PROBE_PRESSURE=9 PROBE_GROW_SWAP=1 RESOURCE_GATE_LOAD_PER_CORE=2 RESOURCE_GATE_MAX_WAIT=0 run resource_gate native
assert_rc 1 'failed pressure cannot bypass valid swap growth'
assert_contains "$T_ERR" 'swap growing' 'independent swap growth is enforced'
PROBE_VM_FAIL=1 PROBE_PRESSURE=4 RESOURCE_GATE_LOAD_PER_CORE=2 RESOURCE_GATE_MAX_WAIT=0 run resource_gate native
assert_rc 1 'failed vm_stat cannot bypass valid critical pressure'
assert_contains "$T_ERR" 'memory pressure critical' 'pressure is enforced without vm_stat'
assert_eq 1 "$(grep -c 'available-memory probe unavailable' "$T_ERR")" 'missing memory warns once'
assert_eq 1 "$(grep -c 'swap probe unavailable' "$T_ERR")" 'missing swap warns once'
PROBE_VM_FAIL=1 PROBE_PRESSURE=9 RESOURCE_GATE_LOAD_PER_CORE=2 run resource_gate native
assert_rc 0 'complete memory probe loss still admits with healthy independent CPU and disk'
assert_eq 1 "$(grep -c '^WARNING:' "$T_ERR")" 'complete memory probe loss warns once'
PROBE_OS=Linux
assert_eq '24.00 16' "$(resource_probe_cpu)" 'Linux uses /proc/loadavg and logical cores'
assert_eq 'normal 8388608 400' "$(resource_probe_memory)" 'Linux uses MemAvailable and cumulative swap-outs'
assert_eq '52428800' "$(resource_probe_disk)" 'disk probe uses available KiB'
PROBE_DF_STATUS=1 run resource_probe_disk
assert_rc 1 'a failed df command cannot supply trusted metrics from partial output'
assert_eq 2 "$(resource_probe_codex)" 'native Codex exec processes count across projects without counting prompts or shims'
assert_eq 2 "$(resource_probe_worktrees "$T_DIR")" 'worktree count handles paths with spaces'
PROBE_PS_FAIL=1 run resource_probe_codex
assert_rc 1 'unreadable process list is not zero processes'
PROBE_GIT_FAIL=1 run resource_probe_worktrees "$T_DIR"
assert_rc 1 'unreadable worktree list is not zero worktrees'
printf 'pswpout invalid\n' >"$T_DIR/vmstat"
run resource_probe_memory
assert_rc 1 'malformed Linux swap-outs are unavailable rather than converted to zero'
printf 'pswpout 100\n' >"$T_DIR/vmstat"
printf 'MemTotal: 16777216 kB\n' >"$T_DIR/meminfo"
run resource_probe_memory
assert_rc 1 'missing Linux available memory is rejected by the probe'

echo '== Linux cgroup memory excludes unrelated host swap activity'
mkdir -p "$T_DIR/cgroup"
printf 'MemAvailable: 33554432 kB\n' >"$T_DIR/meminfo"
printf '17179869184\n' >"$T_DIR/cgroup/memory.max"
printf '10737418240\n' >"$T_DIR/cgroup/memory.current"
printf 'inactive_file 2147483648\n' >"$T_DIR/cgroup/memory.stat"
printf '409600\n' >"$T_DIR/cgroup/memory.swap.current"
printf '0::/ci\n' >"$T_DIR/self-cgroup"
assert_eq '/sys/fs/cgroup/ci' "$(resource_probe_cgroup_dir)" 'a host namespace resolves the process cgroup'
printf '0::/\n' >"$T_DIR/self-cgroup"
assert_eq '/sys/fs/cgroup/' "$(resource_probe_cgroup_dir)" 'a container namespace resolves its mounted cgroup root'
assert_eq 'normal 8388608 400' "$(resource_probe_memory)" 'available memory respects the cgroup limit and reclaimable file pages'
printf 'pswpout 200\n' >"$T_DIR/vmstat"
assert_eq 'normal 8388608 400' "$(resource_probe_memory)" 'host swap-outs do not imply swap growth inside a container'
printf '0.00 0.00 0.00 1/100 100\n' >"$T_DIR/loadavg"
TICKS=0
resource_gate_now() { printf '%s\n' "$TICKS"; }
resource_gate_sleep() {
	TICKS=$((TICKS + $1))
	printf 'pswpout %s\n' "$((200 + TICKS))" >"$T_DIR/vmstat"
	if [ "${CGROUP_SWAP_GROWTH:-0}" = 1 ]; then printf '%s\n' "$((409600 + TICKS * 4096))" >"$T_DIR/cgroup/memory.swap.current"; fi
}
RESOURCE_GATE_MAX_WAIT=2 RESOURCE_GATE_POLL=1 run resource_gate container
assert_rc 0 'the native gate admits a stable container while host swap-outs grow'
assert_eq '' "$(cat "$T_ERR")" 'unrelated host swap causes no warning or wait'
TICKS=0
CGROUP_SWAP_GROWTH=1 RESOURCE_GATE_MAX_WAIT=2 RESOURCE_GATE_POLL=1 run resource_gate container
assert_rc 1 'actual container swap growth still times out'
assert_contains "$T_ERR" 'swap growing' 'the native gate observes scoped swap pressure'
printf '409600\n' >"$T_DIR/cgroup/memory.swap.current"
echo '== explicit memory floors for constrained callers'
dev_memory=$(awk '/^[ ]+memory:/ {print $2}' "$T_ROOT/docker-compose.node.dev.yml")
dev_floor=1 # Explicit override; no Compose configuration calls the gate.
assert_eq 10g "$dev_memory" 'the development container retains its 10 GiB limit'
printf '10737418240\n' >"$T_DIR/cgroup/memory.max"
printf '9126805504\n' >"$T_DIR/cgroup/memory.current"
printf 'inactive_file 0\n' >"$T_DIR/cgroup/memory.stat"
TICKS=0
RESOURCE_GATE_MIN_MEMORY_GB=$dev_floor RESOURCE_GATE_MAX_WAIT=2 RESOURCE_GATE_POLL=1 run resource_gate development
assert_rc 0 'an explicit memory floor admits compilation with 1.5 GiB free in the 10 GiB container'
printf '10200547328\n' >"$T_DIR/cgroup/memory.current"
TICKS=0
RESOURCE_GATE_MIN_MEMORY_GB=$dev_floor RESOURCE_GATE_MAX_WAIT=2 RESOURCE_GATE_POLL=1 run resource_gate development
assert_rc 1 'an explicit memory floor still rejects a container with only 0.5 GiB free'
assert_contains "$T_ERR" "available memory below $dev_floor GB" 'the explicit floor remains enforced'
echo '== explicit memory floor for PHP quality checks'
php_memory=$(awk '/^[ ]+memory:/ {print $2}' "$T_ROOT/docker-compose.php.yml")
php_floor=1
assert_eq 1536m "$php_memory" 'the PHP container retains its 1536 MiB limit'
printf '1610612736\n' >"$T_DIR/cgroup/memory.max"
printf '536870912\n' >"$T_DIR/cgroup/memory.current"
TICKS=0
RESOURCE_GATE_MIN_MEMORY_GB=$php_floor RESOURCE_GATE_MAX_WAIT=2 RESOURCE_GATE_POLL=1 run resource_gate php-quality
assert_rc 0 'the PHP floor admits a quality tool with 1 GiB available'
printf '805306368\n' >"$T_DIR/cgroup/memory.current"
TICKS=0
RESOURCE_GATE_MIN_MEMORY_GB=$php_floor RESOURCE_GATE_MAX_WAIT=2 RESOURCE_GATE_POLL=1 run resource_gate php-quality
assert_rc 1 'the PHP gate rejects quality work with only 768 MiB available'
assert_contains "$T_ERR" "available memory below $php_floor GB" 'the PHP memory floor remains enforced'
printf 'max\n' >"$T_DIR/cgroup/memory.max"
assert_eq 'normal 33554432 400' "$(resource_probe_memory)" 'an unlimited cgroup still uses its own swap counter'
printf 'MemAvailable: 4194304 kB\n' >"$T_DIR/meminfo"
assert_eq 'normal 4194304 400' "$(resource_probe_memory)" 'host memory availability still bounds an unlimited cgroup'
printf '17179869184\n' >"$T_DIR/cgroup/memory.max"
printf '21474836480\n' >"$T_DIR/cgroup/memory.current"
assert_eq 'normal 0 400' "$(resource_probe_memory)" 'an exhausted cgroup has zero available memory'
printf 'invalid\n' >"$T_DIR/cgroup/memory.swap.current"
run resource_probe_memory
assert_rc 1 'malformed cgroup counters do not fall back to host swap'
rm "$T_DIR/cgroup/memory.swap.current"
run resource_probe_memory
assert_rc 1 'missing cgroup counters are unavailable rather than zero'

echo '== proceed, wait, recover and timeout'
RESOURCE_GATE_MAX_WAIT=2 RESOURCE_GATE_POLL=1 RESOURCE_GATE_SWAP_SAMPLE=1
unset AI_CODEX_LOCK_SLOTS
resource_gate_config
assert_eq 12 "$RESOURCE_GATE_CODEX_MAX" 'the emergency Codex ceiling defaults to twelve'
assert_eq 40 "$RESOURCE_GATE_WORKTREES_WARN" 'the worktree warning defaults to forty'
TICKS=0
resource_gate_sleep() { TICKS=$((TICKS + $1)); }
resource_gate_now() { printf '%s\n' "$TICKS"; }
resource_test_record() {
	if [ "${GATE_TEST_PROBE:-}" = "$1" ]; then
		printf 'synthetic probe diagnostic\n' >&2
		printf '%s\n' "${GATE_TEST_VALUE:-}"
		return "${GATE_TEST_STATUS:-0}"
	fi
	printf '%s\n' "$2"
}
resource_probe_cpu() {
	if [ "${RECOVER_CPU:-0}" = 1 ] && [ "$TICKS" -ge 2 ]; then echo '0 16'; else resource_test_record cpu "${GATE_TEST_CPU:-0 16}"; fi
}
resource_probe_memory() {
	if [ "${FAIL_LATER_MEMORY:-0}" = 1 ] && [ "$TICKS" -gt 0 ]; then return 1; fi
	if [ "${CONTINUOUS_SWAP:-0}" = 1 ]; then echo "normal 8388608 $TICKS"
	elif [ "${GROW_SWAP:-0}" = 1 ] && [ "$TICKS" -gt 0 ]; then echo 'normal 8388608 1'
	else resource_test_record memory "${GATE_TEST_MEMORY:-normal 8388608 0}"; fi
}
resource_probe_disk() { resource_test_record disk "${GATE_TEST_DISK:-52428800}"; }
resource_probe_codex() { resource_test_record codex "${GATE_TEST_CODEX_COUNT:-0}"; }
resource_probe_worktrees() { resource_test_record worktrees "${GATE_TEST_WORKTREES:-39}"; }
run resource_gate test
assert_rc 0 'exact memory and disk floors proceed'
assert_eq '' "$(cat "$T_ERR")" 'healthy resources produce no waiting noise'
resource_test_start() { resource_gate 'Codex startup' codex-development && printf 'command started\n'; }
echo '== CI bypass and explicit admission opt-in'
resource_test_ci() {
	local marker=$1 value=$2 override=$3
	local CI GITEA_ACTIONS RESOURCE_GATE_IN_CI
	unset CI GITEA_ACTIONS RESOURCE_GATE_IN_CI
	if [ "$value" != unset ]; then export "$marker=$value"; fi
	if [ "$override" != unset ]; then export RESOURCE_GATE_IN_CI=$override; fi
	TICKS=0
	GATE_TEST_CPU='30 16' GATE_TEST_MEMORY='critical 0 0' GATE_TEST_DISK=0 run resource_test_start
	if [ "$value" = true ] && [ "$override" != 1 ]; then
		assert_rc 0 "$marker admits an overloaded command"
		assert_contains "$T_OUT" 'command started' 'the CI command actually starts'
		assert_eq '' "$(cat "$T_ERR")" 'CI produces no waits or warnings'
		assert_eq 0 "$TICKS" 'CI skips even the initial sampling delay'
	else
		assert_rc 1 "$marker=$value retains overload admission when enabled"
		assert_eq '' "$(cat "$T_OUT")" 'an overloaded command never starts while admission is enabled'
		assert_contains "$T_ERR" 'waiting for resources: load 30/16' 'enabled admission waits for overloaded probes'
		assert_contains "$T_ERR" 'timed out after 2 s' 'enabled admission keeps its deadline'
	fi
}
for marker in CI GITEA_ACTIONS; do
	for override in unset 0 1; do
		resource_test_ci "$marker" true "$override"
	done
	for value in false unset; do
		resource_test_ci "$marker" "$value" 0
	done
done
while read -r pressure available floor expected measured; do
	TICKS=0
	GATE_TEST_MEMORY="$pressure $available 0" RESOURCE_GATE_MIN_MEMORY_GB=$floor run resource_test_start
	assert_rc "$expected" "$pressure with $measured GB available and a $floor GB floor"
	if [ "$expected" = 0 ]; then
		assert_contains "$T_OUT" 'command started' 'healthy pressure and memory admit the command'
		assert_eq '' "$(cat "$T_ERR")" 'admission needs no resource wait'
		assert_eq 1 "$TICKS" 'admission takes only the initial swap sample'
	else
		assert_eq '' "$(cat "$T_OUT")" 'the blocked command never starts'
		assert_contains "$T_ERR" "waiting for resources: memory pressure $pressure (available memory $measured GB)" 'wait names pressure and measured available memory'
		assert_contains "$T_ERR" 'timed out after 2 s (Codex startup)' 'pressure retains the admission deadline'
	fi
done <<'CASES'
warn 34225520 8 0 32.64
warn 16598958 8 1 15.83
warn 25165824 8 0 24.00
warn 16777216 8 0 16.00
warn 16777215 8 1 16.00
warn 12582912 8 1 12.00
critical 25165824 8 1 24.00
warn 12582912 6.5 1 12.00
warn 13631488 6.5 0 13.00
CASES
# A decimal-comma locale, also through LC_ALL which beats LC_NUMERIC, must not change what the gate prints or parses (#2102).
if LC_ALL=de_DE.UTF-8 locale -c LC_NUMERIC 2>/dev/null | grep -q ','; then
	TICKS=0
	LC_ALL=de_DE.UTF-8 GATE_TEST_MEMORY="warn 16598958 0" RESOURCE_GATE_MIN_MEMORY_GB=8 run resource_test_start
	assert_rc 1 'a decimal-comma LC_ALL does not change the admission'
	assert_contains "$T_ERR" '(available memory 15.83 GB)' 'a decimal-comma LC_ALL still prints a decimal point'
else
	printf '  skip decimal-comma locale check: de_DE.UTF-8 is not installed on this machine\n'
fi
TICKS=0
GATE_TEST_MEMORY='warn 34225520 0' GATE_TEST_CODEX_COUNT=5 run resource_test_start
assert_rc 0 'a sixth Codex lane starts with five native executions and measured kernel headroom'
assert_contains "$T_OUT" 'command started' 'the sixth command actually crosses resource admission'
assert_eq '' "$(cat "$T_ERR")" 'the sixth lane needs no disabled gate or wait'
TICKS=0
GATE_TEST_CPU='24 16' RECOVER_CPU=1 run resource_gate recovery
assert_rc 0 'load at 1.5 times cores waits then proceeds after recovery'
assert_eq 1 "$(grep -c '^waiting for resources:' "$T_ERR")" 'one status line per wait'
assert_contains "$T_ERR" 'load 24/16' 'load diagnostic includes the core count'
TICKS=0
GROW_SWAP=1 run resource_gate swap
assert_rc 0 'swap growth waits until the counter stabilises'
assert_contains "$T_ERR" 'swap growing' 'swap already in use alone does not block'
for problem in cpu pressure memory disk swap; do
	TICKS=0
	case "$problem" in
	cpu) GATE_TEST_CPU='24 16' run resource_gate "$problem" ;;
	pressure) GATE_TEST_MEMORY='warn 8388608 0' run resource_gate "$problem" ;;
	memory) GATE_TEST_MEMORY='normal 8388607 0' run resource_gate "$problem" ;;
	disk) GATE_TEST_DISK=52428799 run resource_gate "$problem" ;;
	swap) CONTINUOUS_SWAP=1 run resource_gate "$problem" ;;
	esac
	assert_rc 1 "$problem overload times out"
	assert_contains "$T_ERR" 'timed out after 2 s' "$problem timeout names the maximum wait"
	assert_contains "$T_ERR" 'command not started' "$problem timeout is explicit about admission"
done
TICKS=0
GATE_TEST_CPU='24 16' GATE_TEST_MEMORY='critical 0 0' GATE_TEST_DISK=0 RESOURCE_GATE_MAX_WAIT=0 run resource_gate combined
assert_rc 1 'zero maximum wait fails immediately while overloaded'
assert_contains "$T_ERR" 'load 24/16, memory pressure critical (available memory 0.00 GB), available memory below 8 GB (available memory 0.00 GB), free disk below 50 GB' 'combined pressure is one status line'
GATE_TEST_CPU='24 16' RESOURCE_GATE_LOAD_PER_CORE=2 run resource_gate override
assert_rc 0 'the CPU threshold is overridable'
GATE_TEST_CODEX_COUNT=12 RESOURCE_GATE_MAX_WAIT=0 run resource_gate codex codex-development
assert_rc 1 'a thirteenth Codex run waits at the cross-project ceiling'
assert_contains "$T_ERR" 'codex exec processes 12/12' 'the emergency process ceiling is named'
GATE_TEST_CODEX_COUNT=12 AI_CODEX_LOCK_SLOTS=13 run resource_gate codex codex-development
assert_rc 0 'Codex emergency ceiling is overridable'
GATE_TEST_CODEX_COUNT=99 AI_CODEX_LOCK_SLOTS=0 run resource_gate codex codex-development
assert_rc 0 'zero explicitly disables the emergency ceiling'
GATE_TEST_CODEX_COUNT=99 run resource_gate review
assert_rc 0 'the separate review lane is outside the development ceiling'
GATE_TEST_WORKTREES=40 run resource_warn_worktrees "$T_DIR"
assert_rc 0 'forty worktrees warn without refusing work'
assert_contains "$T_ERR" 'make tidy ARGS="--dry-run"' 'warning offers a review of merged worktrees'
GATE_TEST_WORKTREES=40 RESOURCE_GATE_WORKTREES_WARN=41 run resource_warn_worktrees "$T_DIR"
assert_eq '' "$(cat "$T_ERR")" 'worktree warning is overridable'
echo '== unavailable probes warn once and admit the command'
for probe in cpu memory disk codex worktrees; do
	for value in missing '' invalid -1 '0 0' $'0\n0'; do
		TICKS=0
		status=0
		[ "$value" != missing ] || status=127
		if [ "$probe" = worktrees ]; then
			GATE_TEST_PROBE=$probe GATE_TEST_VALUE=$value GATE_TEST_STATUS=$status run resource_warn_worktrees "$T_DIR"
		else
			GATE_TEST_PROBE=$probe GATE_TEST_VALUE=$value GATE_TEST_STATUS=$status run resource_gate unavailable codex-development
		fi
		assert_rc 0 "$probe probe ($value) admits work"
		assert_contains "$T_ERR" "WARNING: resource gate $probe probe unavailable or invalid" "$probe failure is visible"
		assert_eq 1 "$(wc -l <"$T_ERR" | tr -d ' ')" "$probe failure emits exactly one warning line"
		assert_not_contains "$T_ERR" 'waiting for resources:' "$probe failure never waits for overload"
	done
done
TICKS=0
FAIL_LATER_MEMORY=1 run resource_gate sampling
assert_rc 0 'memory probe failure during sampling admits work'
assert_contains "$T_ERR" 'WARNING: resource gate memory probe' 'sampling failure warns'
TICKS=0
GATE_TEST_CPU='24 16' GATE_TEST_PROBE=disk GATE_TEST_VALUE=invalid run resource_gate partial
assert_rc 1 'an unavailable disk probe cannot bypass measured CPU overload'
assert_contains "$T_ERR" 'waiting for resources:' 'available overloaded metrics still wait'
assert_eq 1 "$(grep -c '^WARNING:' "$T_ERR")" 'an unavailable metric warns once across retries'
for probe in cpu memory disk codex; do
	TICKS=0
	GATE_TEST_PROBE=$probe GATE_TEST_VALUE=invalid GATE_TEST_MEMORY='critical 0 0' GATE_TEST_CPU='30 16' GATE_TEST_CODEX_COUNT=12 run resource_gate partial codex-development
	assert_rc 1 "a missing $probe metric cannot bypass other admission limits"
	assert_contains "$T_ERR" 'timed out' "a missing $probe metric retains the overload deadline"
done
TICKS=0
GATE_TEST_PROBE=disk GATE_TEST_VALUE=invalid GATE_TEST_CODEX_COUNT=12 run resource_gate partial codex-development
assert_rc 1 'the Codex ceiling is enforced when disk is unavailable'
assert_contains "$T_ERR" 'codex exec processes 12/12' 'partial probes retain the Codex ceiling reason'
TICKS=0
GATE_TEST_MEMORY=$'normal\t8388608   0  ' run resource_gate whitespace
assert_rc 0 'valid whitespace is normalized before comparisons'
AI_CODEX_LOCK_SLOTS=invalid run resource_gate invalid
assert_rc 1 'invalid ceilings fail closed'
RESOURCE_GATE_POLL=0 run resource_gate invalid
assert_rc 1 'zero polling interval is refused'
echo '== emergency brake bypasses probes, thresholds, waits and warnings'
resource_probe_cpu() { printf 'probe must not run\n' >&2; return 1; }
resource_probe_memory() { printf 'probe must not run\n' >&2; return 1; }
resource_probe_disk() { printf 'probe must not run\n' >&2; return 1; }
resource_probe_codex() { printf 'probe must not run\n' >&2; return 1; }
resource_probe_worktrees() { printf 'probe must not run\n' >&2; return 1; }
resource_gate_sleep() { printf 'sleep must not run\n' >&2; return 1; }
RESOURCE_GATE_DISABLED=1 RESOURCE_GATE_POLL=invalid AI_CODEX_LOCK_SLOTS=invalid run resource_gate emergency codex-development
assert_rc 0 'the emergency switch admits work even with invalid configuration'
assert_eq '' "$(cat "$T_ERR")" 'disabled admission performs no probes or waits'
RESOURCE_GATE_DISABLED=1 run resource_warn_worktrees "$T_DIR"
assert_rc 0 'the emergency switch also bypasses worktree warnings'
assert_eq '' "$(cat "$T_ERR")" 'disabled worktree warnings do not probe'
RESOURCE_GATE_DISABLED=1 AI_CODEX_LOCK_SLOTS=invalid run resource_gate_config
assert_rc 0 'capacity configuration honours the emergency brake'
assert_eq 0 "$RESOURCE_GATE_CODEX_MAX" 'disabled admission removes optional Codex capacity limits'
echo '== a shortage is said at once (#1997)'
(
	unset RESOURCE_GATE_MIN_MEMORY_GB RESOURCE_GATE_MIN_DISK_GB RESOURCE_GATE_DISABLED
	resource_probe_memory() { printf '%s\n' "$MEM"; }
	resource_probe_disk() { printf '%s\n' "$DISK"; }
	resource_gate_sleep() { echo waited; }
	MEM='normal 16777216 0' DISK=104857600 resource_gate_shortage 'make setup' >"$T_DIR/short-0" 2>&1; echo "$?" >>"$T_DIR/short-0"
	MEM='warn 3145728 0' DISK=31457280 resource_gate_shortage 'make setup' >"$T_DIR/short-1" 2>&1; echo "$?" >>"$T_DIR/short-1"
	MEM='normal unknown 0' DISK='' resource_gate_shortage 'make setup' >"$T_DIR/short-2" 2>&1; echo "$?" >>"$T_DIR/short-2"
	RESOURCE_GATE_DISABLED=1 MEM='warn 3145728 0' DISK=1 resource_gate_shortage 'make setup' >"$T_DIR/short-3" 2>&1; echo "$?" >>"$T_DIR/short-3"
)
assert_eq 0 "$(cat "$T_DIR/short-0")" 'enough memory and disk space say nothing'
assert_contains "$T_DIR/short-1" '3.0 GB of memory are free, 8 GB are expected' 'missing memory is named'
assert_contains "$T_DIR/short-1" '30.0 GB of disk space are free, 50 GB are expected' 'missing disk space is named'
assert_contains "$T_DIR/short-1" 'RESOURCE_GATE_DISABLED=1 make setup' 'the command that goes on is named'
assert_eq 1 "$(tail -n 1 "$T_DIR/short-1")" 'and nothing is started'
assert_not_contains "$T_DIR/short-1" waited 'without waiting'
assert_eq 0 "$(cat "$T_DIR/short-2")" 'values that cannot be read never stop a person'
assert_eq 0 "$(cat "$T_DIR/short-3")" 'the brake can be switched off'

finish
